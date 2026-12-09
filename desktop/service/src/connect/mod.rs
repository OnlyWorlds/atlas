//! `connect <client>` (spec §2l): one local MCP server named `onlyworlds-local` added to an AI
//! app's own settings, by its command (Claude Code) or by its file (Codex, Claude Desktop).

pub mod claude_code;
pub mod codex;
pub mod desktop;
pub mod reconnect;
pub mod text;

use crate::paths;
use crate::switches::Switches;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const NAME: &str = "onlyworlds-local";

/// What `connect` looks at: the sign-in environment Windows gives this user, never the caller's
/// own; in the test build `OW_SERVICE_CLIENT_HOME` and `OW_SERVICE_CLIENT_PATH` replace it.
#[derive(Clone)]
pub struct Env {
    pub home: PathBuf,
    pub roaming: PathBuf,
    pub local: PathBuf,
    pub codex_home: Option<PathBuf>,
    pub path_dirs: Vec<PathBuf>,
    pub pathext: Vec<String>,
    /// The environment a command is run with.
    pub cmd_env: Vec<(String, String)>,
    pub data_dir: PathBuf,
    pub program: PathBuf,
    pub pause: Vec<String>,
}

impl Env {
    pub fn for_service(sw: &Switches, data_dir: &Path) -> Env {
        let mut env: Vec<(String, String)> = sign_in_env();
        let get = |env: &Vec<(String, String)>, k: &str| env.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, v)| v.clone());
        let home = get(&env, "USERPROFILE").map(PathBuf::from).unwrap_or_else(paths::home_dir);
        let roaming = get(&env, "APPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Roaming"));
        let local = get(&env, "LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Local"));
        let mut codex_home = get(&env, "CODEX_HOME").filter(|s| !s.is_empty()).map(PathBuf::from);
        let mut path_dirs: Vec<PathBuf> = get(&env, "PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
        let pathext: Vec<String> = get(&env, "PATHEXT")
            .unwrap_or_else(|| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase())
            .collect();
        let (mut home, mut roaming, mut local) = (home, roaming, local);
        let mut set = |env: &mut Vec<(String, String)>, k: &str, v: String| {
            env.retain(|(n, _)| !n.eq_ignore_ascii_case(k));
            env.push((k.to_string(), v));
        };
        if let Some(h) = &sw.client_home {
            home = h.join("home");
            roaming = h.join("roaming");
            local = h.join("local");
            codex_home = None;
            set(&mut env, "USERPROFILE", home.display().to_string());
            set(&mut env, "HOME", home.display().to_string());
            set(&mut env, "APPDATA", roaming.display().to_string());
            set(&mut env, "LOCALAPPDATA", local.display().to_string());
            env.retain(|(n, _)| !n.eq_ignore_ascii_case("CODEX_HOME"));
        }
        if let Some(p) = &sw.client_path {
            path_dirs = vec![p.clone()];
            set(&mut env, "PATH", p.display().to_string());
        }
        Env { home, roaming, local, codex_home, path_dirs, pathext, cmd_env: env, data_dir: data_dir.to_path_buf(), program: paths::own_exe(), pause: sw.pause.clone() }
    }
}

#[cfg(windows)]
fn sign_in_env() -> Vec<(String, String)> {
    crate::win::proc::sign_in_env().unwrap_or_else(|_| std::env::vars().collect())
}
#[cfg(not(windows))]
fn sign_in_env() -> Vec<(String, String)> {
    std::env::vars().collect()
}

#[derive(Debug)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    pub where_: Option<Value>,
}

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>, where_: Option<&Path>) -> Error {
        Error { code, message: message.into(), where_: where_.map(|p| json!(p.display().to_string())) }
    }
    pub fn cmd(code: &'static str, message: impl Into<String>, cmd: &str) -> Error {
        Error { code, message: message.into(), where_: Some(json!(cmd)) }
    }
}

/// C (§8.5).
pub struct C {
    pub client: &'static str,
    pub found: bool,
    pub connected: bool,
    pub changed: bool,
    pub by: &'static str,
    pub where_: Value,
    pub restart: bool,
    pub copy: Value,
}

impl C {
    pub fn json(&self) -> Value {
        json!({
            "client": self.client, "found": self.found, "connected": self.connected, "changed": self.changed,
            "by": self.by, "where": self.where_, "restart": self.restart, "copy": self.copy,
        })
    }
}

pub fn client_name(c: &str) -> Option<&'static str> {
    match c {
        "claude-code" => Some("claude-code"),
        "codex" => Some("codex"),
        "claude-desktop" => Some("claude-desktop"),
        _ => None,
    }
}

pub fn run(env: &Env, client: &str, unconnect: bool) -> Result<Value, Error> {
    let Some(client) = client_name(client) else {
        return Err(Error::new("unknown_client", "That is none of claude-code, codex and claude-desktop.", None));
    };
    let c = match (client, unconnect) {
        ("claude-code", false) => claude_code::connect(env)?,
        ("claude-code", true) => claude_code::unconnect(env)?,
        ("codex", false) => codex::connect(env)?,
        ("codex", true) => codex::unconnect(env)?,
        ("claude-desktop", false) => desktop::connect(env)?,
        _ => desktop::unconnect(env)?,
    };
    Ok(c.json())
}

/// Each app's state, learned by reading; no process is started (§2l).
pub fn status(env: &Env) -> Value {
    let list = vec![claude_code::status(env).json(), codex::status(env).json(), desktop::status(env).json()];
    json!({ "clients": list })
}

/// The entry for any other AI app (§2l): no token.
pub fn setup() -> Value {
    let program = paths::own_exe().display().to_string();
    let snippet = format!(
        "{{\"mcpServers\": {{\"{NAME}\": {{\"command\": {}, \"args\": [\"mcp\"]}}}}}}",
        serde_json::to_string(&program).unwrap()
    );
    json!({ "name": NAME, "command": program, "args": ["mcp"], "json": snippet })
}

/// Whether a command string names this program's own file, by its identity on disk.
pub fn is_this_program(env: &Env, command: &str) -> bool {
    #[cfg(windows)]
    {
        match (crate::win::sec::file_id(Path::new(command)), crate::win::sec::file_id(&env.program)) {
            (Ok(a), Ok(b)) => a == b,
            _ => false,
        }
    }
    #[cfg(not(windows))]
    {
        std::fs::canonicalize(command).ok() == std::fs::canonicalize(&env.program).ok()
    }
}

// ---- writing another program's settings file whole (§2l) -------------------------------------

/// Writes `path` whole, and only over the very bytes that were read: a file beside it with the
/// original's access list, the original read again (once more from the start if it changed), the
/// swap, the read-back. `make` turns the bytes read (None: no file) into the new bytes, or None for
/// no change. Returns whether the file changed.
pub fn write_whole(env: &Env, path: &Path, make: &dyn Fn(Option<&[u8]>) -> Result<Option<Vec<u8>>, Error>) -> Result<bool, Error> {
    for attempt in 0..2 {
        let orig = match std::fs::read(path) {
            Ok(b) => Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => return Err(Error::new("settings_unreadable", "The settings file cannot be read.", Some(path))),
        };
        let Some(new) = make(orig.as_deref())? else { return Ok(false) };
        let tmp = beside(path);
        let pending = env.data_dir.join(paths::CONNECT_PENDING);
        let _ = std::fs::write(&pending, tmp.display().to_string());
        let cleanup = |tmp: &Path| {
            let _ = std::fs::remove_file(tmp);
            let _ = std::fs::remove_file(&pending);
        };
        let made = (|| -> std::io::Result<()> {
            use std::io::Write;
            #[cfg(windows)]
            let mut f = if orig.is_some() {
                crate::win::sec::create_new_with_dacl_of(&tmp, path)?
            } else {
                std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?
            };
            #[cfg(not(windows))]
            let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
            f.write_all(&new)?;
            f.sync_all()
        })();
        if made.is_err() {
            cleanup(&tmp);
            return Err(Error::new("write_failed", "The new settings file could not be written beside the old one.", Some(path)));
        }
        crate::kept::pause_at(&env.data_dir, &env.pause, "settings-before-swap");
        let again = match std::fs::read(path) {
            Ok(b) => Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => Some(vec![]),
        };
        if again != orig {
            cleanup(&tmp);
            if attempt == 0 {
                continue;
            }
            return Err(Error::new("settings_changed", "The settings file changed while it was being written; it was left as it is.", Some(path)));
        }
        let swapped = if orig.is_some() { crate::kept::replace_file(&tmp, path) } else { std::fs::rename(&tmp, path) };
        if swapped.is_err() {
            cleanup(&tmp);
            return Err(Error::new("write_failed", "The new settings file could not be swapped in.", Some(path)));
        }
        let _ = std::fs::remove_file(&pending);
        let back = std::fs::read(path).ok();
        return after_swap(env, path, orig.as_deref(), &new, back);
    }
    unreachable!()
}

/// After the swap: what was read back (`back`) is what was written, or the answer is `write_failed`.
/// The old bytes are put back only over exactly our own bytes, and through the same swap (a file
/// beside it with the original's access list, swapped in); a file another writer changed is left as
/// they made it, and the answer says so (§2l; gate 1, P-S4).
fn after_swap(env: &Env, path: &Path, orig: Option<&[u8]>, new: &[u8], back: Option<Vec<u8>>) -> Result<bool, Error> {
    if back.as_deref() == Some(new) {
        return Ok(true);
    }
    // the read-back did not give our bytes: look once more at what the file holds now
    let now = match back {
        Some(b) => Some(b),
        None => std::fs::read(path).ok(),
    };
    if now.as_deref() != Some(new) {
        return Err(Error::new(
            "write_failed",
            "The settings file was changed by another program just after it was written; it was left as that program made it.",
            Some(path),
        ));
    }
    let put = match orig {
        // the file was made by this write: it goes again
        None => std::fs::remove_file(path),
        Some(o) => swap_in(env, path, o),
    };
    match put {
        Ok(()) => Err(Error::new("write_failed", "What was read back was not what was written; the file was put back as it was.", Some(path))),
        Err(_) => Err(Error::new("write_failed", "What was read back was not what was written, and the file could not be put back as it was.", Some(path))),
    }
}

/// `bytes` swapped in over `path` by a file beside it with the original's access list.
fn swap_in(env: &Env, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = beside(path);
    let pending = env.data_dir.join(paths::CONNECT_PENDING);
    let _ = std::fs::write(&pending, tmp.display().to_string());
    let r = (|| -> std::io::Result<()> {
        #[cfg(windows)]
        let mut f = crate::win::sec::create_new_with_dacl_of(&tmp, path)?;
        #[cfg(not(windows))]
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        crate::kept::replace_file(&tmp, path)
    })();
    let _ = std::fs::remove_file(&tmp);
    let _ = std::fs::remove_file(&pending);
    r
}

fn beside(path: &Path) -> PathBuf {
    let name = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    path.with_file_name(format!("{name}.onlyworlds-{}.tmp", std::process::id()))
}

/// A file beside a settings file left by a kill is removed at the service's next start (§2l): only
/// a `connect-pending` older than this start, so a verb's write under way at that moment keeps its
/// file (the verb and the service share the one name of §8.2; gate 1, P-N4).
pub fn clear_pending(data_dir: &Path, began: std::time::SystemTime) {
    let p = data_dir.join(paths::CONNECT_PENDING);
    let older = std::fs::metadata(&p).and_then(|m| m.modified()).map(|t| t < began).unwrap_or(false);
    if !older {
        return;
    }
    if let Ok(s) = std::fs::read_to_string(&p) {
        let t = PathBuf::from(s.trim());
        if t.file_name().map(|n| n.to_string_lossy().contains(".onlyworlds-")).unwrap_or(false) {
            let _ = std::fs::remove_file(&t);
        }
        let _ = std::fs::remove_file(&p);
    }
}

/// A path as a person would type it in a command line: in double quotes when it holds a space.
pub fn quote_for_person(s: &str) -> String {
    if s.contains([' ', '&', '(', ')', ';', ',', '=', '^', '@']) {
        format!("\"{s}\"")
    } else {
        s.to_string()
    }
}

#[cfg(test)]
mod put_back_tests {
    use super::*;

    fn temp() -> PathBuf {
        let d = crate::tests_anywhere::temp("putback");
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Gate 1, P-S4: a file another writer changed after our swap is left as they made it, and the
    /// answer says so; a file that holds exactly our bytes gets the old ones back, through a swap.
    #[test]
    fn the_old_bytes_go_back_only_over_our_own() {
        let d = temp();
        let env = Env::for_service(&Switches::default(), &d);
        let path = d.join("config.toml");
        // another writer wrote after the swap: the read-back holds their bytes
        std::fs::write(&path, b"theirs\n").unwrap();
        let e = after_swap(&env, &path, Some(b"old\n"), b"ours\n", Some(b"theirs\n".to_vec())).unwrap_err();
        assert_eq!(e.code, "write_failed");
        assert_eq!(std::fs::read(&path).unwrap(), b"theirs\n", "another writer's file is left as they made it");
        assert!(e.message.contains("another program"), "the answer says so: {}", e.message);
        // the read-back failed, and the file holds exactly our bytes: the old ones go back
        std::fs::write(&path, b"ours\n").unwrap();
        let e = after_swap(&env, &path, Some(b"old\n"), b"ours\n", None).unwrap_err();
        assert_eq!(e.code, "write_failed");
        assert_eq!(std::fs::read(&path).unwrap(), b"old\n");
        // no copy of the settings is left beside it
        let left: Vec<_> = std::fs::read_dir(&d).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.contains(".onlyworlds-")).collect();
        assert!(left.is_empty(), "{left:?}");
    }
}
