//! The verbs (spec §8.4): for the check and for a careful person, not a product surface. Each but
//! `launch` prints one line of JSON (the method's result, or `{"error": {"code", "message"}}`) and
//! exits 0, or 1 on an error.

use crate::{connect, kept, paths, switches};
use serde_json::{json, Value};

pub const HELP: &str = "onlyworlds-service: the OnlyWorlds local service.
  (no argument)            run the service
  mcp                      the bridge an AI app starts
  --version                print the version
  status | start | stop | quit
  worlds | hold <folder> | drop <world id> | reread <world id>
  attachments | disconnect <attachment id> | answer <question id> allow|always|not_now
  allow list | allow reset [<name> [<world id>]]
  record [<world id>] [--before <number>] [--limit <n>] | problems [<world id>]
  connect <client> | unconnect <client> | connect status | setup
  connect release [--service-running] | connect restore
  (clients: claude-code, codex, claude-desktop)";

fn print(v: &Value) {
    println!("{v}");
}

fn fail(code: &str, message: &str) -> i32 {
    print(&json!({"error": {"code": code, "message": message}}));
    1
}

fn bad(message: &str) -> i32 {
    fail("bad_request", message)
}

pub fn run(args: &[String]) -> i32 {
    let sw = match switches::read() {
        Ok(s) => s,
        Err(name) => return bad(&format!("bad switch {name}")),
    };
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    // done by the verb's own process, with no service needed
    match a.as_slice() {
        ["connect", "status"] => {
            let dir = paths::data_dir(&sw);
            let _ = kept::ensure_data_dir(&dir);
            print(&connect::status(&connect::Env::for_service(&sw, &dir)));
            return 0;
        }
        // bundle job §2c: matched before the client match, where they would parse as clients
        ["connect", "release"] | ["connect", "release", "--service-running"] => {
            let dir = paths::data_dir(&sw);
            let _ = kept::ensure_data_dir(&dir);
            let env = connect::Env::for_service(&sw, &dir);
            // the output lists what was released even when reconnect.json could not be written
            // (`kept` false, exit 1: gate 1, B-S3)
            let (v, kept_ok) = connect::reconnect::release(&env, a.len() == 3);
            print(&v);
            return if kept_ok { 0 } else { 1 };
        }
        ["connect", "restore"] => {
            let dir = paths::data_dir(&sw);
            let _ = kept::ensure_data_dir(&dir);
            print(&connect::reconnect::restore(&connect::Env::for_service(&sw, &dir)));
            return 0;
        }
        ["connect", client] | ["unconnect", client] => {
            let dir = paths::data_dir(&sw);
            let _ = kept::ensure_data_dir(&dir);
            let env = connect::Env::for_service(&sw, &dir);
            return match connect::run(&env, client, a[0] == "unconnect") {
                Ok(v) => {
                    print(&v);
                    0
                }
                Err(e) => fail(e.code, &e.message),
            };
        }
        ["setup"] => {
            print(&connect::setup());
            return 0;
        }
        _ => {}
    }
    let (method, params): (&str, Value) = match a.as_slice() {
        ["status"] => ("ow/status", json!({})),
        ["start"] => return start(&sw),
        ["stop"] => ("ow/stop", json!({})),
        ["quit"] => ("ow/quit", json!({})),
        ["worlds"] => ("ow/worlds", json!({})),
        ["hold", folder] => ("ow/hold", json!({"folder": folder})),
        ["drop", w] => ("ow/drop", json!({"world": w})),
        ["reread", w] => ("ow/reread", json!({"world": w})),
        ["attachments"] => ("ow/attachments", json!({})),
        ["disconnect", id] => ("ow/disconnect", json!({"attachment": id})),
        ["answer", q, ans] if matches!(*ans, "allow" | "always" | "not_now") => ("ow/answer", json!({"question": q, "answer": ans})),
        ["allow", "list"] => ("ow/allow/list", json!({})),
        ["allow", "reset"] => ("ow/allow/reset", json!({})),
        ["allow", "reset", n] => ("ow/allow/reset", json!({"name": n})),
        ["allow", "reset", n, w] => ("ow/allow/reset", json!({"name": n, "world": w})),
        ["record", rest @ ..] => match record_params(rest) {
            Some(p) => ("ow/record", p),
            None => return bad("record [<world id>] [--before <number>] [--limit <n>]"),
        },
        ["problems"] => ("ow/problems", json!({})),
        ["problems", w] => ("ow/problems", json!({"world": w})),
        #[cfg(feature = "test-build")]
        ["door-sddl", n] => return door_sddl(&sw, n.parse().unwrap_or(1)),
        _ => return bad("unknown verb; see --help"),
    };
    request(&sw, method, params, method == "ow/status")
}

fn record_params(rest: &[&str]) -> Option<Value> {
    let mut p = json!({});
    let mut i = 0;
    while i < rest.len() {
        match rest[i] {
            "--before" => {
                p["before"] = json!(rest.get(i + 1)?.parse::<u64>().ok()?);
                i += 2;
            }
            "--limit" => {
                p["limit"] = json!(rest.get(i + 1)?.parse::<u64>().ok()?);
                i += 2;
            }
            w if !w.starts_with("--") && p.get("world").is_none() => {
                p["world"] = json!(w);
                i += 1;
            }
            _ => return None,
        }
    }
    Some(p)
}

#[cfg(windows)]
enum Reach {
    Answer(Value),
    NotRunning,
    NotOurs,
}

/// One request through the door as a control client.
#[cfg(windows)]
fn call(sw: &switches::Switches, method: &str, params: Value) -> Reach {
    use crate::door::{read_line, ConnectError, Sender};
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let dir = paths::data_dir(sw);
    rt.block_on(async {
        let Ok(sid) = crate::win::sec::user_sid() else { return Reach::NotRunning };
        let pipe = paths::pipe_name(&sid, sw);
        let conn = match crate::win::pipe::connect_checked(&pipe, &paths::own_exe(), std::time::Duration::from_secs(5)).await {
            Ok(c) => c,
            Err(ConnectError::NotOurs) => return Reach::NotOurs,
            Err(_) => return Reach::NotRunning,
        };
        let Some(token) = kept::client_token(&dir) else { return Reach::NotRunning };
        let (r, w) = tokio::io::split(conn);
        let (sender, task) = Sender::spawn(w);
        let mut reader = tokio::io::BufReader::new(r);
        let mut buf = Vec::new();
        sender.send(json!({"jsonrpc": "2.0", "id": 1, "method": "ow/hello", "params": {"token": token, "role": "control", "pid": std::process::id()}}).to_string());
        sender.send(json!({"jsonrpc": "2.0", "id": 2, "method": method, "params": params}).to_string());
        let wait = if method == "ow/hold" { 600 } else { 120 };
        let got = tokio::time::timeout(std::time::Duration::from_secs(wait), async {
            loop {
                if read_line(&mut reader, &mut buf).await.is_err() {
                    return None;
                }
                let Ok(v) = serde_json::from_slice::<Value>(&buf) else { continue };
                if v.get("id") == Some(&json!(2)) {
                    return Some(v);
                }
                if v.get("id") == Some(&json!(1)) && v.get("error").is_some() {
                    return Some(v);
                }
            }
        })
        .await;
        sender.close();
        let _ = task.await;
        match got {
            Ok(Some(v)) => Reach::Answer(v),
            _ => Reach::NotRunning,
        }
    })
}

#[cfg(windows)]
fn request(sw: &switches::Switches, method: &str, params: Value, is_status: bool) -> i32 {
    let dir = paths::data_dir(sw);
    match call(sw, method, params) {
        Reach::NotRunning if is_status => {
            print(&json!({"state": "not_running", "stopped": kept::kept_says_stopped(&dir)}));
            0
        }
        Reach::NotOurs if is_status => {
            print(&json!({"state": "not_ours", "stopped": kept::kept_says_stopped(&dir)}));
            0
        }
        Reach::NotRunning => fail("not_running", "OnlyWorlds is not running on this computer."),
        Reach::NotOurs => fail("not_ours", "Another program holds the door."),
        Reach::Answer(v) => {
            if let Some(r) = v.get("result") {
                print(r);
                0
            } else {
                let e = &v["error"];
                let code = e.pointer("/data/code").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| {
                    if e["code"] == -32601 {
                        "method_not_found".into()
                    } else {
                        "bad_request".into()
                    }
                });
                fail(&code, e["message"].as_str().unwrap_or(""))
            }
        }
    }
}

#[cfg(not(windows))]
fn request(_sw: &switches::Switches, _m: &str, _p: Value, _s: bool) -> i32 {
    fail("not_running", "This program's door is written for Windows only.")
}

/// `start`: starts the program if it is not running, as the bridge starts it, waiting up to 10 s
/// for the door; undoes Stop; prints `status`'s answer.
#[cfg(windows)]
fn start(sw: &switches::Switches) -> i32 {
    match call(sw, "ow/status", json!({})) {
        Reach::NotOurs => return fail("not_ours", "Another program holds the door."),
        Reach::Answer(_) => {}
        Reach::NotRunning => {
            if crate::win::sec::is_elevated() {
                return fail("not_running", "An elevated program starts no service.");
            }
            launch_service(true);
            let end = std::time::Instant::now() + std::time::Duration::from_secs(10);
            loop {
                if let Reach::Answer(_) = call(sw, "ow/status", json!({})) {
                    break;
                }
                if std::time::Instant::now() > end {
                    return fail("not_running", "The service did not open its door inside 10 s.");
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
    if let Reach::Answer(v) = call(sw, "ow/start", json!({})) {
        if v.get("error").is_some() {
            return request(sw, "ow/status", json!({}), true);
        }
    }
    request(sw, "ow/status", json!({}), true)
}

#[cfg(not(windows))]
fn start(_sw: &switches::Switches) -> i32 {
    fail("not_running", "This program's door is written for Windows only.")
}

/// The bridge's start of the service: a short-lived `launch` of this program (§2c). False when
/// the bridge is elevated: it starts no service.
#[cfg(windows)]
pub fn launch_from_bridge() -> bool {
    launch_service(false)
}

/// The argument by which the `start` verb, and nothing else, asks `launch` to pass on the window's
/// `OW_DESKTOP_*` switches (job 2's §2j; the test build only: the bridge never passes it).
pub const WINDOW_SWITCHES_ARG: &str = "--window-switches";

/// A short-lived `launch` of this program. `window_switches`: the `start` verb's launch, which in the
/// test build passes the window's `OW_DESKTOP_*` switches on to the service it starts.
#[cfg(windows)]
fn launch_service(window_switches: bool) -> bool {
    if crate::win::sec::is_elevated() {
        return false;
    }
    let sw = switches::read().unwrap_or_default();
    let dir = paths::data_dir(&sw);
    let _ = kept::ensure_data_dir(&dir);
    let env: Vec<(String, String)> = std::env::vars().collect();
    let args: &[&str] = if window_switches && switches::TEST_BUILD { &["launch", WINDOW_SWITCHES_ARG] } else { &["launch"] };
    crate::win::proc::run_hidden_wait(&paths::own_exe(), args, &dir, &env, std::time::Duration::from_secs(5)).is_ok()
}
#[cfg(not(windows))]
pub fn launch_from_bridge() -> bool {
    false
}

/// `launch`: starts the service detached and exits at once: the same program file, no argument, no
/// handles, the data folder as its working folder, the sign-in environment plus the test switches.
#[cfg(windows)]
pub fn launch(args: &[String]) -> i32 {
    let window_switches = args.iter().any(|a| a == WINDOW_SWITCHES_ARG);
    let sw = switches::read().unwrap_or_default();
    let dir = paths::data_dir(&sw);
    if kept::ensure_data_dir(&dir).is_err() {
        return 1;
    }
    let mut env = crate::win::proc::sign_in_env().unwrap_or_default();
    if switches::TEST_BUILD {
        for n in switches::NAMES {
            if let Ok(v) = std::env::var(n) {
                env.retain(|(k, _)| !k.eq_ignore_ascii_case(n));
                env.push((n.to_string(), v));
            }
        }
        if window_switches {
            // the window's switches, so the window the tray's `Open the window` starts carries them
            for (k, v) in std::env::vars() {
                if k.to_ascii_uppercase().starts_with("OW_DESKTOP_") {
                    env.retain(|(x, _)| !x.eq_ignore_ascii_case(&k));
                    env.push((k, v));
                }
            }
        }
    }
    match crate::win::proc::start_detached(&paths::own_exe(), &[], &dir, &env) {
        Ok(_) => 0,
        Err(_) => 1,
    }
}
#[cfg(not(windows))]
pub fn launch(_args: &[String]) -> i32 {
    1
}

#[cfg(all(windows, feature = "test-build"))]
fn door_sddl(sw: &switches::Switches, n: usize) -> i32 {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let Ok(sid) = crate::win::sec::user_sid() else { return 1 };
    let pipe = paths::pipe_name(&sid, sw);
    let r = rt.block_on(crate::win::pipe::read_back_dacls(&pipe, n));
    let list: Vec<Value> = r.into_iter().map(|x| match x {
        Ok(s) => json!(s),
        Err(e) => json!({"error": e}),
    }).collect();
    print(&json!({"sid": sid, "instances": list}));
    0
}
