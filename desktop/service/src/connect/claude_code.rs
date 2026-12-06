//! Claude Code, by its own command, never its settings file (§2l). The entry in `.claude.json` in
//! the user's home is read first, read only (never by `claude mcp get`): if it is there, `claude mcp
//! remove`; then `claude mcp add`. Its output is never read, only whether each command succeeded.

use super::{quote_for_person, Env, Error, C, NAME};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

const LIMIT: Duration = Duration::from_secs(30);

/// `claude`, looked for as Windows itself would find a command: the search path, with its list of extensions.
pub fn find(env: &Env) -> Option<PathBuf> {
    for dir in &env.path_dirs {
        for ext in &env.pathext {
            let p = dir.join(format!("claude{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn add_args(env: &Env) -> Vec<String> {
    let mut a: Vec<String> = ["mcp", "add", "--transport", "stdio", "--scope", "user", NAME, "--"].iter().map(|s| s.to_string()).collect();
    a.push(env.program.display().to_string());
    a.push("mcp".into());
    a
}
fn remove_args() -> Vec<String> {
    ["mcp", "remove", NAME, "--scope", "user"].iter().map(|s| s.to_string()).collect()
}

/// The command for a person to run, when `claude` is not found.
fn copy_text(env: &Env) -> String {
    format!(
        "claude mcp add --transport stdio --scope user {NAME} -- {} mcp",
        quote_for_person(&env.program.display().to_string())
    )
}

fn shown(program: &Path, args: &[String]) -> String {
    let mut s = quote_for_person(&program.display().to_string());
    for a in args {
        s.push(' ');
        s.push_str(&quote_for_person(a));
    }
    s
}

/// The entry `mcpServers.onlyworlds-local` in `.claude.json` (Claude Code's user scope), read only.
fn entry_there(env: &Env) -> Result<bool, Error> {
    let p = env.home.join(".claude.json");
    match std::fs::read(&p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(Error::new("settings_unreadable", ".claude.json cannot be read.", Some(&p))),
        Ok(b) => {
            let t = super::text::decode(&b).ok_or_else(|| Error::new("settings_unreadable", ".claude.json does not read.", Some(&p)))?;
            let v: Value = serde_json::from_str(t.text.trim_start_matches('\u{feff}'))
                .map_err(|_| Error::new("settings_unreadable", ".claude.json does not read as JSON.", Some(&p)))?;
            Ok(v.get("mcpServers").and_then(|m| m.get(NAME)).is_some())
        }
    }
}

/// Runs one command in the data folder, with 30 s; a script through the system's own command interpreter.
fn run(env: &Env, program: &Path, args: &[String]) -> Result<(), Error> {
    let shown = shown(program, args);
    let ps = program.display().to_string();
    if ps.contains('"') || ps.contains('%') {
        return Err(Error::cmd("bad_request", "The path of claude holds a character that cannot be passed on safely.", &shown));
    }
    let ext = program.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    // through the command interpreter, a `%` or `"` in an argument (this program's own path among
    // them) would be read as a variable or a quote: refused as the claude path is (gate 1, P-N5)
    if ext != "exe" && ext != "com" && args.iter().any(|a| a.contains('"') || a.contains('%')) {
        return Err(Error::cmd("bad_request", "The path of this program holds a character that cannot be passed on safely through the command interpreter.", &shown));
    }
    #[cfg(windows)]
    {
        use crate::win::proc::{quote_arg, run_in_job, system_cmd, RunOutcome};
        let (app, cmdline) = if ext == "exe" || ext == "com" {
            let mut c = quote_arg(&ps);
            for a in args {
                c.push(' ');
                c.push_str(&quote_arg(a));
            }
            (program.to_path_buf(), c)
        } else {
            // cmd /d /s /c ""<program>" <arguments>"
            let mut inner = format!("\"{ps}\"");
            for a in args {
                inner.push(' ');
                if a.is_empty() || a.contains([' ', '&', '|', '<', '>', '^', '(', ')', ',', ';', '=', '@']) {
                    inner.push_str(&format!("\"{a}\""));
                } else {
                    inner.push_str(a);
                }
            }
            let cmd = system_cmd();
            (cmd, format!("cmd /d /s /c \"{inner}\""))
        };
        match run_in_job(&app, &cmdline, &env.data_dir, &env.cmd_env, LIMIT) {
            Ok(RunOutcome::Exited(0)) => Ok(()),
            Ok(RunOutcome::Exited(_)) => Err(Error::cmd("command_failed", "The command failed.", &shown)),
            Ok(RunOutcome::TimedOut) => Err(Error::cmd("command_timed_out", "The command did not finish inside 30 s; it was ended.", &shown)),
            Err(_) => Err(Error::cmd("command_failed", "The command could not be started.", &shown)),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (ext, env);
        let st = std::process::Command::new(program).args(args).current_dir(&env.data_dir).status();
        match st {
            Ok(s) if s.success() => Ok(()),
            _ => Err(Error::cmd("command_failed", "The command failed.", &shown)),
        }
    }
}

pub fn connect(env: &Env) -> Result<C, Error> {
    let Some(claude) = find(env) else {
        return Ok(C { client: "claude-code", found: false, connected: false, changed: false, by: "none", where_: Value::Null, restart: false, copy: json!(copy_text(env)) });
    };
    if entry_there(env)? {
        run(env, &claude, &remove_args())?;
    }
    let args = add_args(env);
    run(env, &claude, &args)?;
    Ok(C { client: "claude-code", found: true, connected: true, changed: true, by: "command", where_: json!(shown(&claude, &args)), restart: true, copy: Value::Null })
}

pub fn unconnect(env: &Env) -> Result<C, Error> {
    let Some(claude) = find(env) else {
        return Ok(C { client: "claude-code", found: false, connected: false, changed: false, by: "none", where_: Value::Null, restart: false, copy: Value::Null });
    };
    // the same road as connect: `.claude.json` is read first; with no entry there is nothing to
    // take away, and nothing is run (gate 1, guess 7)
    if !entry_there(env)? {
        return Ok(C { client: "claude-code", found: true, connected: false, changed: false, by: "command", where_: Value::Null, restart: false, copy: Value::Null });
    }
    let args = remove_args();
    run(env, &claude, &args)?;
    Ok(C { client: "claude-code", found: true, connected: false, changed: true, by: "command", where_: json!(shown(&claude, &args)), restart: true, copy: Value::Null })
}

/// Learned by reading `.claude.json`; no process is started.
pub fn status(env: &Env) -> C {
    let found = find(env).is_some();
    let p = env.home.join(".claude.json");
    let connected = entry_there(env).unwrap_or(false);
    C {
        client: "claude-code",
        found,
        connected,
        changed: false,
        by: "command",
        where_: if p.exists() { json!(p.display().to_string()) } else { Value::Null },
        restart: false,
        copy: if found { Value::Null } else { json!(copy_text(env)) },
    }
}
