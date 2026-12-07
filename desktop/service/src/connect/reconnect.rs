//! `connect release [--service-running]` and `connect restore` (bundle job §2c, §8.10): what an
//! uninstall unconnects is remembered for an hour in `reconnect.json`, so the install of the same
//! upgrade connects it again. Both verbs and the file's shape are a contract from the bundle job on:
//! a later version's installer runs this version's verbs.
//!
//! `reconnect.json`: `{"clients":[…],"service_running":true|false,"written":"<ISO time>"}`
//! `connect release`: `{"released":[…],"failed":[{"client":…,"code":…}],"kept":true|false}` (gate 1, B-S3: `kept`)
//! `connect restore`: `{"restored":[…],"failed":[…],"dropped":[…],"launch":…,"stale":…}`

use super::{claude_code, codex, desktop, Env};
use crate::kept::{Kept, Loaded};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime};

pub const FILE: &str = "reconnect.json";
/// A file older than this, by its `written` (UTC), is removed unread.
pub const FRESH_FOR: Duration = Duration::from_secs(3600);
/// The clients, in the order they are released and restored.
const ORDER: [&str; 3] = ["claude-code", "codex", "claude-desktop"];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Remembered {
    pub clients: Vec<String>,
    pub service_running: bool,
    pub written: String,
}

fn kept(env: &Env) -> Kept {
    Kept { dir: env.data_dir.clone(), pause: env.pause.clone() }
}

/// Whether `release` takes `client` away: `connect status` reads it as connected; Claude Desktop
/// also when one of its files holds our entry and another does not (read as not connected).
fn connected(env: &Env, client: &str) -> bool {
    match client {
        "claude-code" => claude_code::status(env).connected,
        "codex" => codex::status(env).connected,
        _ => desktop::status(env).connected || desktop::holds_in_any(env),
    }
}

/// Unconnects every client that is connected, by the same road as `unconnect <client>`, then
/// writes `reconnect.json` at every run (code gate 3, note 4: a write can fail): the clients whose
/// unconnect succeeded, possibly none. Returns
/// the output and whether the file was written: the output lists what was released either way,
/// with `kept` beside it (gate 1, B-S3: a failed write loses nothing already unconnected).
pub fn release(env: &Env, service_running: bool) -> (Value, bool) {
    let mut released: Vec<String> = vec![];
    let mut failed: Vec<Value> = vec![];
    for client in ORDER {
        if !connected(env, client) {
            continue;
        }
        match super::run(env, client, true) {
            // `claude` gone from the search path: the entry could not be taken away
            Ok(c) if c["found"] == json!(false) => failed.push(json!({"client": client, "code": "not_found"})),
            Ok(_) => {
                // released (gate 1, lens B's note): Claude Desktop taken out of some of its files is
                // recorded, so a restore writes its entry back to every file; a file that still holds
                // it is named in `failed` too
                released.push(client.to_string());
                if client == "claude-desktop" && desktop::holds_in_any(env) {
                    failed.push(json!({"client": client, "code": "write_failed"}));
                }
            }
            Err(e) => failed.push(json!({"client": client, "code": e.code})),
        }
    }
    let file = Remembered { clients: released.clone(), service_running, written: crate::util::now_iso() };
    let kept_ok = kept(env).save(FILE, &file).is_ok();
    (json!({"released": released, "failed": failed, "kept": kept_ok}), kept_ok)
}

/// Whether a file written at `written` is within the hour at `now`. A time that does not read, or
/// one ahead of `now`, is not.
pub fn fresh(written: &str, now: SystemTime) -> bool {
    match crate::util::parse_iso(written) {
        Some(t) => now.duration_since(t).map(|age| age <= FRESH_FOR).unwrap_or(false),
        None => false,
    }
}

/// Connects again each client a fresh `reconnect.json` lists, by the same road as `connect
/// <client>`; removes each one connected or not found from the list, and the file when the list is
/// empty. A file past the hour is removed unread. With no file, nothing is done.
pub fn restore(env: &Env) -> Value {
    let empty = |stale: bool| json!({"restored": [], "failed": [], "dropped": [], "launch": false, "stale": stale});
    let k = kept(env);
    let file: Remembered = match k.load::<Remembered>(FILE) {
        Loaded::Absent => return empty(false),
        // a file that does not read is set aside under another name, as every kept file is
        Loaded::SetAside(_) => return empty(false),
        Loaded::Read(f) => f,
    };
    if !fresh(&file.written, SystemTime::now()) {
        let _ = std::fs::remove_file(k.path(FILE));
        return empty(true);
    }
    let mut restored: Vec<String> = vec![];
    let mut dropped: Vec<String> = vec![];
    let mut failed: Vec<Value> = vec![];
    let mut left: Vec<String> = vec![];
    for client in &file.clients {
        if super::client_name(client).is_none() {
            dropped.push(client.clone());
            continue;
        }
        match super::run(env, client, false) {
            Ok(c) if c["found"] == json!(false) => dropped.push(client.clone()),
            Ok(_) => restored.push(client.clone()),
            Err(e) => {
                failed.push(json!({"client": client, "code": e.code}));
                left.push(client.clone());
            }
        }
    }
    if left.is_empty() {
        let _ = std::fs::remove_file(k.path(FILE));
    } else {
        let _ = k.save(FILE, &Remembered { clients: left, ..file.clone() });
    }
    json!({"restored": restored, "failed": failed, "dropped": dropped, "launch": file.service_running, "stale": false})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hour_by_written() {
        let now = crate::util::parse_iso("2026-12-07T12:00:00.000Z").unwrap();
        assert!(fresh("2026-12-07T11:00:00.000Z", now), "exactly an hour is within it");
        assert!(fresh("2026-12-07T11:59:59.000Z", now));
        assert!(!fresh("2026-12-07T10:59:59.999Z", now), "past the hour");
        assert!(!fresh("2026-12-07T12:00:01.000Z", now), "ahead of the clock");
        assert!(!fresh("not a time", now));
    }
}
