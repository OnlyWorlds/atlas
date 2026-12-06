//! Where things are: the data folder (spec §8.2), the door's name (§2b), this program's own file.

use crate::switches::Switches;
use std::path::{Path, PathBuf};

pub const TOKEN: &str = "token";
pub const HELD: &str = "held.json";
pub const ALLOW: &str = "allow.json";
pub const STOPPED: &str = "state.json";
pub const CONNECT_PENDING: &str = "connect-pending";
pub const LOG: &str = "service.log";
pub const READS_LOG: &str = "reads.log";

/// `OnlyWorlds/service/` under `%LOCALAPPDATA%`, or the test build's `OW_SERVICE_DATA_DIR`.
pub fn data_dir(sw: &Switches) -> PathBuf {
    if let Some(d) = &sw.data_dir {
        return d.clone();
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join("AppData").join("Local"));
    base.join("OnlyWorlds").join("service")
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

/// `\\.\pipe\onlyworlds.service.<SID>`, with `.<suffix>` in the test build when `OW_SERVICE_PIPE` is set.
pub fn pipe_name(sid: &str, sw: &Switches) -> String {
    match &sw.pipe_suffix {
        Some(s) => format!(r"\\.\pipe\onlyworlds.service.{sid}.{s}"),
        None => format!(r"\\.\pipe\onlyworlds.service.{sid}"),
    }
}

pub fn own_exe() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| PathBuf::from("onlyworlds-service.exe"))
}

/// The Node child's program and the glue, beside this program (§2f). The checks that run
/// anywhere point them elsewhere (`set_child_paths`).
pub fn node_exe() -> PathBuf {
    CHILD.get().map(|c| c.0.clone()).unwrap_or_else(|| beside("node.exe"))
}
pub fn glue_js() -> PathBuf {
    CHILD.get().map(|c| c.1.clone()).unwrap_or_else(|| beside("onlyworlds-service.mjs"))
}
static CHILD: std::sync::OnceLock<(PathBuf, PathBuf)> = std::sync::OnceLock::new();
#[cfg(test)]
pub fn set_child_paths(node: PathBuf, glue: PathBuf) {
    let _ = CHILD.set((node, glue));
}
fn beside(name: &str) -> PathBuf {
    own_exe().parent().map(|p| p.join(name)).unwrap_or_else(|| PathBuf::from(name))
}

/// Whether `inner` is `outer` or lies inside it, compared on final paths, case aside (Windows).
pub fn is_within(inner: &Path, outer: &Path) -> bool {
    let norm = |p: &Path| {
        let s = p.to_string_lossy().replace('/', "\\").to_lowercase();
        let s = s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s);
        s.trim_end_matches('\\').to_string()
    };
    let (i, o) = (norm(inner), norm(outer));
    i == o || i.starts_with(&(o + "\\"))
}

/// A final path without the `\\?\` prefix `canonicalize` gives, for showing and for Node.
pub fn plain(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}
