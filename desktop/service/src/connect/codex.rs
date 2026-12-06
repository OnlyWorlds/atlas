//! Codex, always by its file (§2l): the table `[mcp_servers.onlyworlds-local]` in `config.toml`,
//! edited in the text itself so that every other line, comment and its order stay as they were.
//! The parser (toml_edit) only says where things are; the result is parsed again before it is written.

use super::text::{self, Text};
use super::{is_this_program, write_whole, Env, Error, C, NAME};
use serde_json::{json, Value};
use std::ops::Range;
use std::path::{Path, PathBuf};
use toml_edit::{ImDocument, Item, Table};

const HEADER: &str = "[mcp_servers.onlyworlds-local]";

fn dir(env: &Env) -> PathBuf {
    env.codex_home.clone().unwrap_or_else(|| env.home.join(".codex"))
}

fn not_found() -> C {
    C { client: "codex", found: false, connected: false, changed: false, by: "none", where_: Value::Null, restart: false, copy: Value::Null }
}

/// A TOML literal string, or a basic string with its escapes when the path holds an apostrophe.
pub fn toml_string(s: &str) -> String {
    if !s.contains('\'') && !s.chars().any(|c| c.is_control()) {
        return format!("'{s}'");
    }
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

enum Found<'a> {
    Absent,
    Table(&'a Table),
}

/// Why the entry's place is a shape this writer does not rewrite.
#[derive(Debug, PartialEq)]
enum Shape {
    /// `mcp_servers` itself is an inline table: no table header can be added beside it.
    InlineServers,
    /// The entry is written inline, or by dotted keys.
    Other,
}

/// Where the entry is. Written inline or by dotted keys elsewhere, it is `settings_unreadable`.
fn locate<'a>(doc: &'a ImDocument<&str>, raw: &str) -> Result<Found<'a>, Shape> {
    let r = locate_any(doc, raw);
    if r.is_err() && matches!(doc.as_table().get("mcp_servers"), Some(Item::Value(v)) if v.is_inline_table()) {
        return Err(Shape::InlineServers);
    }
    r.map_err(|_| Shape::Other)
}

/// `settings_unreadable` for a shape this writer does not rewrite; for an inline `mcp_servers`, the
/// message says so and gives the entry to add by hand (gate 1, P-N3).
fn shape_error(s: Shape, program: Option<&str>, path: &Path) -> Error {
    match (s, program) {
        (Shape::InlineServers, Some(p)) => Error::new(
            "settings_unreadable",
            format!("config.toml holds mcp_servers as an inline table, which OnlyWorlds does not rewrite; the file was left as it is. To connect Codex by hand, add this entry inside that table: onlyworlds-local = {{ command = {}, args = [\"mcp\"] }}", toml_string(p)),
            Some(path),
        ),
        (Shape::InlineServers, None) => Error::new(
            "settings_unreadable",
            "config.toml holds mcp_servers as an inline table, which OnlyWorlds does not rewrite; the file was left as it is. If it holds an entry onlyworlds-local, take it out by hand.",
            Some(path),
        ),
        (Shape::Other, _) => Error::new("settings_unreadable", "An entry onlyworlds-local is written inline or by dotted keys; the file was left as it is.", Some(path)),
    }
}

fn locate_any<'a>(doc: &'a ImDocument<&str>, raw: &str) -> Result<Found<'a>, ()> {
    let Some(ms) = doc.as_table().get("mcp_servers") else { return Ok(Found::Absent) };
    match ms {
        Item::Table(t) => match t.get(NAME) {
            None => Ok(Found::Absent),
            Some(Item::Table(e)) => {
                if e.is_dotted() || e.is_implicit() {
                    return Err(());
                }
                let Some(span) = e.span() else { return Err(()) };
                // the span is the whole table: its header is its first line, less a comment
                let first = &raw[span.start..line_end(raw, span.start)];
                let header = first.split('#').next().unwrap_or("").trim();
                if header != HEADER {
                    return Err(());
                }
                Ok(Found::Table(e))
            }
            Some(_) => Err(()),
        },
        Item::Value(v) => {
            // an inline mcp_servers: a table header could not be added beside it
            let _ = v;
            Err(())
        }
        _ => Err(()),
    }
}

fn entry_values(e: &Table) -> (Option<String>, Option<Vec<String>>) {
    let command = e.get("command").and_then(|i| i.as_str()).map(str::to_string);
    let args = e.get("args").and_then(|i| i.as_array()).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect::<Vec<_>>()).filter(|v| {
        e.get("args").and_then(|i| i.as_array()).map(|a| a.len() == v.len()).unwrap_or(false)
    });
    (command, args)
}

fn line_start(s: &str, at: usize) -> usize {
    s[..at].rfind('\n').map(|i| i + 1).unwrap_or(0)
}
fn line_end(s: &str, at: usize) -> usize {
    s[at..].find('\n').map(|i| at + i + 1).unwrap_or(s.len())
}

fn read_text(b: Option<&[u8]>, path: &Path) -> Result<Text, Error> {
    match b {
        None => Ok(text::new_text()),
        Some(b) => text::decode(b).ok_or_else(|| Error::new("settings_unreadable", "config.toml does not read as text.", Some(path))),
    }
}

fn parse<'a>(t: &'a str, path: &Path) -> Result<ImDocument<&'a str>, Error> {
    ImDocument::parse(t).map_err(|_| Error::new("settings_unreadable", "config.toml does not read as TOML; it was left as it is.", Some(path)))
}

/// The new text with the entry naming this program, or None when it is there already.
pub fn connected_text(raw: &str, eol: &str, program: &str, same: &dyn Fn(&str) -> bool, path: &Path) -> Result<Option<String>, Error> {
    let doc = parse(raw, path)?;
    let found = locate(&doc, raw).map_err(|s| shape_error(s, Some(program), path))?;
    let cmd_text = toml_string(program);
    let new = match found {
        Found::Absent => {
            let mut s = raw.to_string();
            if !s.is_empty() && !s.ends_with('\n') {
                s.push_str(eol);
            }
            if !s.is_empty() {
                s.push_str(eol);
            }
            s.push_str(&format!("{HEADER}{eol}command = {cmd_text}{eol}args = [\"mcp\"]{eol}"));
            s
        }
        Found::Table(e) => {
            let (command, args) = entry_values(e);
            if command.as_deref().map(same).unwrap_or(false) && args.as_deref() == Some(&["mcp".to_string()][..]) {
                return Ok(None);
            }
            // ours by its name: command and args replaced, its other keys kept
            let header_end = line_end(raw, e.span().unwrap().start);
            let mut edits: Vec<(Range<usize>, String)> = vec![];
            let mut inserts = String::new();
            match e.get("command").and_then(|i| i.as_value()).and_then(|v| v.span()) {
                Some(sp) => edits.push((sp, cmd_text.clone())),
                None => inserts.push_str(&format!("command = {cmd_text}{eol}")),
            }
            match e.get("args").and_then(|i| i.as_value()).and_then(|v| v.span()) {
                Some(sp) => edits.push((sp, "[\"mcp\"]".into())),
                None => inserts.push_str(&format!("args = [\"mcp\"]{eol}")),
            }
            if !inserts.is_empty() {
                edits.push((header_end..header_end, inserts));
            }
            edits.sort_by_key(|(r, _)| std::cmp::Reverse(r.start));
            let mut s = raw.to_string();
            for (r, t) in edits {
                s.replace_range(r, &t);
            }
            s
        }
    };
    // parsed again: the entry is there, as written, and the rest still reads
    let doc = parse(&new, path).map_err(|_| Error::new("write_failed", "The edited config.toml would not read.", Some(path)))?;
    match locate(&doc, &new) {
        Ok(Found::Table(e)) => {
            let (c, a) = entry_values(e);
            if c.as_deref() != Some(program) || a.as_deref() != Some(&["mcp".to_string()][..]) {
                return Err(Error::new("write_failed", "The edited config.toml does not hold the entry as written.", Some(path)));
            }
        }
        _ => return Err(Error::new("write_failed", "The edited config.toml does not hold the entry.", Some(path))),
    }
    Ok(Some(new))
}

fn header_spans(t: &Table, path: &mut Vec<String>, out: &mut Vec<(usize, Vec<String>)>) {
    if let Some(sp) = t.span() {
        out.push((sp.start, path.clone()));
    }
    for (k, item) in t.iter() {
        path.push(k.to_string());
        match item {
            Item::Table(sub) => header_spans(sub, path, out),
            Item::ArrayOfTables(a) => {
                for sub in a.iter() {
                    header_spans(sub, path, out);
                }
            }
            _ => {}
        }
        path.pop();
    }
}

/// The text with the table and its sub-tables taken out; the blank line before it stays.
pub fn unconnected_text(raw: &str, path: &Path) -> Result<Option<String>, Error> {
    let doc = parse(raw, path)?;
    let found = locate(&doc, raw).map_err(|s| shape_error(s, None, path))?;
    let Found::Table(_) = found else { return Ok(None) };
    let mut heads = vec![];
    header_spans(doc.as_table(), &mut vec![], &mut heads);
    let ours = vec!["mcp_servers".to_string(), NAME.to_string()];
    let is_ours = |p: &Vec<String>| p.len() >= 2 && p[..2] == ours[..];
    let mut starts: Vec<(usize, bool)> = heads.iter().filter(|(s, p)| *s > 0 || !p.is_empty()).map(|(s, p)| (line_start(raw, *s), is_ours(p))).collect();
    starts.sort();
    starts.dedup();
    // each table of ours, the main one and every sub-table wherever it stands, runs to the next
    // header; blank and comment lines just before a table that is not ours are not ours (P-N3)
    let mut cuts: Vec<Range<usize>> = vec![];
    for (i, (start, mine)) in starts.iter().enumerate() {
        if !mine {
            continue;
        }
        let next = starts.get(i + 1).map(|(s, _)| *s).unwrap_or(raw.len());
        let next_is_ours = starts.get(i + 1).map(|(_, m)| *m).unwrap_or(false);
        let mut end = next;
        while !next_is_ours && end > *start {
            let ls = line_start(raw, end - 1);
            let line = raw[ls..end].trim();
            if (line.is_empty() || line.starts_with('#')) && ls > *start {
                end = ls;
            } else {
                break;
            }
        }
        cuts.push(*start..end);
    }
    let mut s = raw.to_string();
    for r in cuts.into_iter().rev() {
        s.replace_range(r, "");
    }
    let doc = parse(&s, path).map_err(|_| Error::new("write_failed", "The edited config.toml would not read.", Some(path)))?;
    if !matches!(locate(&doc, &s), Ok(Found::Absent)) {
        return Err(Error::new("write_failed", "The entry is still there after it was taken out.", Some(path)));
    }
    Ok(Some(s))
}

pub fn connect(env: &Env) -> Result<C, Error> {
    let d = dir(env);
    if !d.is_dir() {
        return Ok(not_found());
    }
    let path = d.join("config.toml");
    let program = env.program.display().to_string();
    let changed = write_whole(env, &path, &|orig| {
        let t = read_text(orig, &path)?;
        let same = |c: &str| is_this_program(env, c);
        Ok(connected_text(&t.text, t.eol, &program, &same, &path)?.map(|s| text::encode(&t, &s)))
    })
    .map_err(|mut e| {
        e.where_.get_or_insert(json!(path.display().to_string()));
        e
    })?;
    Ok(C { client: "codex", found: true, connected: true, changed, by: "file", where_: json!(path.display().to_string()), restart: changed, copy: Value::Null })
}

pub fn unconnect(env: &Env) -> Result<C, Error> {
    let d = dir(env);
    if !d.is_dir() {
        return Ok(not_found());
    }
    let path = d.join("config.toml");
    if !path.exists() {
        return Ok(C { client: "codex", found: true, connected: false, changed: false, by: "file", where_: json!(path.display().to_string()), restart: false, copy: Value::Null });
    }
    let changed = write_whole(env, &path, &|orig| {
        let t = read_text(orig, &path)?;
        Ok(unconnected_text(&t.text, &path)?.map(|s| text::encode(&t, &s)))
    })?;
    Ok(C { client: "codex", found: true, connected: false, changed, by: "file", where_: json!(path.display().to_string()), restart: changed, copy: Value::Null })
}

pub fn status(env: &Env) -> C {
    let d = dir(env);
    if !d.is_dir() {
        return not_found();
    }
    let path = d.join("config.toml");
    let connected = std::fs::read(&path)
        .ok()
        .and_then(|b| text::decode(&b))
        .and_then(|t| {
            let doc = ImDocument::parse(t.text.as_str()).ok()?;
            match locate(&doc, &t.text) {
                Ok(Found::Table(e)) => {
                    let (c, a) = entry_values(e);
                    Some(c.map(|c| is_this_program(env, &c)).unwrap_or(false) && a.as_deref() == Some(&["mcp".to_string()][..]))
                }
                _ => Some(false),
            }
        })
        .unwrap_or(false);
    C { client: "codex", found: true, connected, changed: false, by: "file", where_: json!(path.display().to_string()), restart: false, copy: Value::Null }
}

#[cfg(test)]
mod tests {
    use super::*;
    const P: &str = r"C:\Program Files\OnlyWorlds\onlyworlds-service.exe";
    fn never(_: &str) -> bool {
        false
    }

    #[test]
    fn adds_and_removes_keeping_the_rest() {
        let orig = "# my settings\r\nmodel = \"o4\"\r\n\r\n[mcp_servers.onlyworlds]\r\ncommand = \"npx\" # hosted\r\nargs = []\r\n\r\n# next\r\n[profiles.x]\r\na = 120\r\n";
        let p = Path::new("config.toml");
        let new = connected_text(orig, "\r\n", P, &never, p).unwrap().unwrap();
        assert!(new.starts_with(orig));
        assert!(new.ends_with("\r\n\r\n[mcp_servers.onlyworlds-local]\r\ncommand = 'C:\\Program Files\\OnlyWorlds\\onlyworlds-service.exe'\r\nargs = [\"mcp\"]\r\n"));
        let back = unconnected_text(&new, p).unwrap().unwrap();
        // the blank line connect put before it stays
        assert_eq!(back, format!("{orig}\r\n"));
    }

    #[test]
    fn replaces_ours_keeping_its_other_keys() {
        let orig = "[mcp_servers.onlyworlds-local]\ncommand = \"old.exe\"\nargs = [\n  \"x\",\n]\nstartup_timeout_sec = 20\n\n[mcp_servers.onlyworlds-local.env]\nA = \"b\"\n\n# kept\n[other]\nz = 1\n";
        let p = Path::new("config.toml");
        let new = connected_text(orig, "\n", P, &never, p).unwrap().unwrap();
        assert!(new.contains("startup_timeout_sec = 20"));
        assert!(new.contains("command = 'C:\\Program Files"));
        assert!(new.contains("args = [\"mcp\"]\nstartup"));
        let back = unconnected_text(&new, p).unwrap().unwrap();
        // the blank line before the next table is not ours: it stays
        assert_eq!(back, "\n# kept\n[other]\nz = 1\n");
    }

    #[test]
    fn inline_or_dotted_is_unreadable() {
        let p = Path::new("config.toml");
        assert!(connected_text("mcp_servers = { onlyworlds-local = { command = \"x\" } }\n", "\n", P, &never, p).is_err());
        assert!(connected_text("[mcp_servers]\nonlyworlds-local.command = \"x\"\n", "\n", P, &never, p).is_err());
        assert!(connected_text("not toml [\n", "\n", P, &never, p).is_err());
    }

    #[test]
    fn apostrophe_is_a_basic_string() {
        let p = Path::new("config.toml");
        let prog = r"C:\Users\O'Brien\ow\onlyworlds-service.exe";
        let new = connected_text("", "\n", prog, &never, p).unwrap().unwrap();
        assert!(new.contains("command = \"C:\\\\Users\\\\O'Brien"));
        let doc = ImDocument::parse(new.as_str()).unwrap();
        assert_eq!(doc.as_table()["mcp_servers"][NAME]["command"].as_str(), Some(prog));
    }

    /// Gate 1, P-N3: a sub-table of ours after another table goes too.
    #[test]
    fn a_sub_table_after_another_table_goes_too() {
        let p = Path::new("config.toml");
        let orig = "[mcp_servers.onlyworlds-local]\ncommand = 'x.exe'\nargs = [\"mcp\"]\n\n[other]\nz = 1\n\n[mcp_servers.onlyworlds-local.env]\nA = \"b\"\n";
        let back = unconnected_text(orig, p).unwrap().unwrap();
        assert!(!back.contains("onlyworlds-local"), "{back:?}");
        assert!(back.contains("[other]\nz = 1\n"), "{back:?}");
        assert!(ImDocument::parse(back.as_str()).is_ok());
    }

    /// Gate 1, P-N3: an inline mcp_servers is still refused, and the message says what to add by hand.
    #[test]
    fn an_inline_table_is_refused_with_the_lines_to_add() {
        let p = Path::new("config.toml");
        let e = connected_text("mcp_servers = { other = { command = \"y\" } }\n", "\n", P, &never, p).unwrap_err();
        assert_eq!(e.code, "settings_unreadable");
        assert!(e.message.contains("inline"), "{}", e.message);
        assert!(e.message.contains("onlyworlds-local = { command = 'C:"), "{}", e.message);
    }

    #[test]
    fn same_entry_is_left_alone() {
        let p = Path::new("config.toml");
        let orig = "[mcp_servers.onlyworlds-local]\ncommand = 'C:\\x.exe'\nargs = [\"mcp\"]\n";
        assert!(connected_text(orig, "\n", P, &|_| true, p).unwrap().is_none());
    }
}
