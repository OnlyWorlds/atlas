//! Claude Desktop (§2l): the key `mcpServers.onlyworlds-local` in the file the installed app reads.
//! A package install's file is `LocalCache\Roaming\Claude\claude_desktop_config.json` inside each
//! `Packages\Claude_*` folder under the local application data; a classic install's is
//! `Claude\claude_desktop_config.json` under the roaming one. Every one of those that is there is
//! written. The file is written again with 2-space indentation, its keys in their order.

use super::text::{self, Text};
use super::{is_this_program, write_whole, Env, Error, C, NAME};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

const FILE: &str = "claude_desktop_config.json";

/// The files the installed app reads, in the order found.
pub fn targets(env: &Env) -> Vec<PathBuf> {
    let mut out = vec![];
    let packages = env.local.join("Packages");
    if let Ok(rd) = std::fs::read_dir(&packages) {
        let mut names: Vec<String> = rd
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with("Claude_"))
            .collect();
        names.sort();
        for n in names {
            out.push(packages.join(n).join("LocalCache").join("Roaming").join("Claude").join(FILE));
        }
    }
    let roaming = env.roaming.join("Claude");
    if roaming.is_dir() {
        out.push(roaming.join(FILE));
    }
    out
}

fn not_found(env: &Env) -> C {
    C {
        client: "claude-desktop",
        found: false,
        connected: false,
        changed: false,
        by: "none",
        where_: Value::Null,
        restart: false,
        // the answer says to use setup
        copy: json!(format!("{} setup", super::quote_for_person(&env.program.display().to_string()))),
    }
}

fn read_json(b: Option<&[u8]>, path: &Path) -> Result<(Text, Map<String, Value>), Error> {
    let unreadable = || Error::new("settings_unreadable", "The settings file does not read as JSON; it was left as it is.", Some(path));
    match b {
        None => Ok((text::new_text(), Map::new())),
        Some(b) => {
            let t = text::decode(b).ok_or_else(unreadable)?;
            let s = t.text.trim_start_matches('\u{feff}');
            if s.trim().is_empty() {
                return Err(unreadable());
            }
            // a key twice in one object would collapse into one: a shape not rewritten (gate 1, P-N6)
            if has_duplicate_keys(s) {
                return Err(Error::new("settings_unreadable", "The settings file holds a key twice in one object; it was left as it is.", Some(path)));
            }
            match serde_json::from_str::<Value>(s) {
                Ok(Value::Object(m)) => Ok((t, m)),
                _ => Err(unreadable()),
            }
        }
    }
}

/// Whether any object in the JSON text holds a key twice (false for text that does not read).
fn has_duplicate_keys(s: &str) -> bool {
    use serde::de::{DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
    struct Walk;
    impl<'de> DeserializeSeed<'de> for Walk {
        type Value = bool;
        fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<bool, D::Error> {
            d.deserialize_any(Walk)
        }
    }
    impl<'de> Visitor<'de> for Walk {
        type Value = bool;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("JSON")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<bool, A::Error> {
            let mut seen = std::collections::HashSet::new();
            let mut dup = false;
            while let Some(k) = a.next_key::<String>()? {
                dup |= !seen.insert(k);
                dup |= a.next_value_seed(Walk)?;
            }
            Ok(dup)
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<bool, A::Error> {
            let mut dup = false;
            while let Some(d) = a.next_element_seed(Walk)? {
                dup |= d;
            }
            Ok(dup)
        }
        fn visit_bool<E>(self, _: bool) -> Result<bool, E> { Ok(false) }
        fn visit_i64<E>(self, _: i64) -> Result<bool, E> { Ok(false) }
        fn visit_u64<E>(self, _: u64) -> Result<bool, E> { Ok(false) }
        fn visit_i128<E>(self, _: i128) -> Result<bool, E> { Ok(false) }
        fn visit_u128<E>(self, _: u128) -> Result<bool, E> { Ok(false) }
        fn visit_f64<E>(self, _: f64) -> Result<bool, E> { Ok(false) }
        fn visit_str<E>(self, _: &str) -> Result<bool, E> { Ok(false) }
        fn visit_unit<E>(self) -> Result<bool, E> { Ok(false) }
        fn visit_none<E>(self) -> Result<bool, E> { Ok(false) }
    }
    let mut de = serde_json::Deserializer::from_str(s);
    Walk.deserialize(&mut de).unwrap_or(false)
}

fn render(t: &Text, m: &Map<String, Value>, had_newline: bool) -> Vec<u8> {
    let mut s = serde_json::to_string_pretty(&Value::Object(m.clone())).unwrap();
    if had_newline {
        s.push('\n');
    }
    text::encode(t, &text::with_eol(&s, t.eol))
}

fn holds_entry(env: &Env, m: &Map<String, Value>) -> bool {
    let Some(e) = m.get("mcpServers").and_then(|v| v.get(NAME)) else { return false };
    let cmd = e.get("command").and_then(Value::as_str).map(|c| is_this_program(env, c)).unwrap_or(false);
    cmd && e.get("args") == Some(&json!(["mcp"]))
}

fn connect_one(env: &Env, path: &Path) -> Result<bool, Error> {
    if let Some(dir) = path.parent() {
        if !dir.is_dir() {
            std::fs::create_dir_all(dir).map_err(|_| Error::new("write_failed", "The settings folder could not be made.", Some(path)))?;
        }
    }
    let program = env.program.display().to_string();
    write_whole(env, path, &|orig| {
        let (t, mut m) = read_json(orig, path)?;
        if holds_entry(env, &m) {
            return Ok(None);
        }
        let had_newline = orig.map(|b| b.ends_with(b"\n")).unwrap_or(true);
        let servers = m.entry("mcpServers").or_insert_with(|| json!({}));
        let Value::Object(servers) = servers else {
            return Err(Error::new("settings_unreadable", "mcpServers is not an object; the file was left as it is.", Some(path)));
        };
        match servers.get_mut(NAME) {
            // ours by its name: replaced, its other keys kept
            Some(Value::Object(e)) => {
                e.insert("command".into(), json!(program));
                e.insert("args".into(), json!(["mcp"]));
            }
            _ => {
                servers.insert(NAME.into(), json!({"command": program, "args": ["mcp"]}));
            }
        }
        Ok(Some(render(&t, &m, had_newline)))
    })
}

fn unconnect_one(env: &Env, path: &Path) -> Result<bool, Error> {
    if !path.exists() {
        return Ok(false);
    }
    write_whole(env, path, &|orig| {
        let (t, mut m) = read_json(orig, path)?;
        let had_newline = orig.map(|b| b.ends_with(b"\n")).unwrap_or(true);
        let Some(Value::Object(servers)) = m.get_mut("mcpServers") else { return Ok(None) };
        if servers.shift_remove(NAME).is_none() {
            return Ok(None);
        }
        // an mcpServers left empty stays
        Ok(Some(render(&t, &m, had_newline)))
    })
}

fn where_of(paths: &[String]) -> Value {
    match paths.len() {
        0 => Value::Null,
        1 => json!(paths[0]),
        _ => json!(paths),
    }
}

pub fn connect(env: &Env) -> Result<C, Error> {
    let targets = targets(env);
    if targets.is_empty() {
        return Ok(not_found(env));
    }
    let mut written = vec![];
    let mut changed = false;
    let mut first_err = None;
    for t in &targets {
        match connect_one(env, t) {
            Ok(ch) => {
                changed |= ch;
                written.push(t.display().to_string());
            }
            Err(e) => {
                first_err.get_or_insert(e);
            }
        }
    }
    if written.is_empty() {
        return Err(first_err.unwrap());
    }
    Ok(C {
        client: "claude-desktop",
        found: true,
        connected: written.len() == targets.len(),
        changed,
        by: "file",
        where_: where_of(&written),
        restart: changed,
        copy: Value::Null,
    })
}

pub fn unconnect(env: &Env) -> Result<C, Error> {
    let targets = targets(env);
    if targets.is_empty() {
        return Ok(not_found(env));
    }
    let mut written = vec![];
    let mut changed = false;
    let mut first_err = None;
    for t in &targets {
        match unconnect_one(env, t) {
            Ok(ch) => {
                changed |= ch;
                written.push(t.display().to_string());
            }
            Err(e) => {
                first_err.get_or_insert(e);
            }
        }
    }
    if written.is_empty() {
        return Err(first_err.unwrap());
    }
    Ok(C { client: "claude-desktop", found: true, connected: false, changed, by: "file", where_: where_of(&written), restart: changed, copy: Value::Null })
}

/// Whether any of the files the installed app reads holds our entry (bundle job §2c: an entry in
/// one of two files, read as not connected, is released too).
pub fn holds_in_any(env: &Env) -> bool {
    targets(env).iter().any(|p| std::fs::read(p).ok().and_then(|b| read_json(Some(&b), p).ok()).map(|(_, m)| holds_entry(env, &m)).unwrap_or(false))
}

pub fn status(env: &Env) -> C {
    let targets = targets(env);
    if targets.is_empty() {
        return not_found(env);
    }
    let every = targets.iter().all(|p| {
        std::fs::read(p).ok().and_then(|b| read_json(Some(&b), p).ok()).map(|(_, m)| holds_entry(env, &m)).unwrap_or(false)
    });
    let paths: Vec<String> = targets.iter().map(|p| p.display().to_string()).collect();
    C { client: "claude-desktop", found: true, connected: every, changed: false, by: "file", where_: where_of(&paths), restart: false, copy: Value::Null }
}

#[cfg(test)]
mod gate1_tests {
    use super::*;

    /// Gate 1, P-N6: an integer past u64 is written back exactly, and a key twice in one object
    /// is a shape this writer does not rewrite (the file is left as it is).
    #[test]
    fn big_integers_kept_and_duplicate_keys_refused() {
        let p = Path::new("claude_desktop_config.json");
        let raw = br#"{"big": 123456789012345678901234567890, "neg": -98765432109876543210, "f": 1.5, "mcpServers": {}}"#;
        let (t, m) = read_json(Some(raw), p).unwrap();
        let out = String::from_utf8(render(&t, &m, false)).unwrap();
        assert!(out.contains("123456789012345678901234567890"), "{out}");
        assert!(out.contains("-98765432109876543210"), "{out}");
        let dup = br#"{"mcpServers": {"x": {"command": "a"}, "x": {"command": "b"}}}"#;
        let e = read_json(Some(dup), p).unwrap_err();
        assert_eq!(e.code, "settings_unreadable");
    }
}
