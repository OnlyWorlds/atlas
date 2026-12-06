//! One connection on the door (spec §2b, §8.5): the hello with the token, then a bridge's or a
//! control client's methods. Every message is one line of JSON-RPC 2.0.

use super::calls::{self, CallReq};
use super::{status_json, worlds, ConnInfo, Svc};
use crate::door::{read_line, BoxConn, ReadError, Sender};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::BufReader;
use tokio::sync::watch;

pub fn ok(id: &Value, result: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string()
}
pub fn err(id: &Value, code: &str, message: &str) -> String {
    let n = match code {
        "bad_request" => -32602,
        "method_not_found" => -32601,
        _ => -32000,
    };
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": n, "message": message, "data": {"code": code}}}).to_string()
}
fn err_where(id: &Value, code: &str, message: &str, where_: &Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32000, "message": message, "data": {"code": code, "where": where_}}}).to_string()
}

pub async fn handle(svc: Svc, conn: BoxConn) {
    let (r, w) = tokio::io::split(conn);
    let mut reader = BufReader::new(r);
    let (sender, writer) = Sender::spawn(w);
    let mut buf = Vec::new();
    // the first line must come inside 5 s, and carry the token
    let first = tokio::time::timeout(Duration::from_secs(5), read_line(&mut reader, &mut buf)).await;
    if !matches!(first, Ok(Ok(()))) {
        sender.close();
        return;
    }
    let Ok(hello) = serde_json::from_slice::<Value>(&buf) else {
        sender.close();
        return;
    };
    let p = &hello["params"];
    let token_ok = hello["method"] == "ow/hello"
        && p["token"].as_str().map(|t| crate::util::ct_eq(t.as_bytes(), &svc.token)).unwrap_or(false);
    if !token_ok {
        // a missing or wrong token closes the connection with no answer
        sender.close();
        return;
    }
    let id = hello["id"].clone();
    let role = p["role"].as_str().unwrap_or("");
    if role != "bridge" && role != "control" {
        sender.send(err(&id, "bad_request", "role must be bridge or control"));
        sender.close();
        return;
    }
    let bridge = role == "bridge";
    let pid = p["pid"].clone();
    let cid = svc.next_id();
    let (kill_tx, mut kill_rx) = watch::channel(false);
    {
        let mut c = svc.lock();
        if bridge && !c.on {
            sender.send(err(&id, "stopped", "OnlyWorlds is stopped."));
            sender.close();
            return;
        }
        c.conns.insert(cid, ConnInfo { sender: sender.clone(), kill: kill_tx, bridge, attachment: None, subscribed: None });
        sender.send(ok(&id, json!({"version": svc.version, "state": c.state_str(), "started": svc.started})));
    }
    loop {
        let line = tokio::select! {
            r = read_line(&mut reader, &mut buf) => r,
            _ = kill_rx.changed() => Err(ReadError::Closed),
        };
        match line {
            Ok(()) => {}
            Err(_) => break,
        }
        if sender.is_closed() {
            break;
        }
        let msg: Value = match serde_json::from_slice(&buf) {
            Ok(v) => v,
            Err(_) => {
                sender.send(err(&Value::Null, "bad_request", "The request does not read as JSON."));
                continue;
            }
        };
        let id = msg.get("id").cloned().unwrap_or(Value::Null);
        let method = msg["method"].as_str().unwrap_or("").to_string();
        let params = msg.get("params").cloned().unwrap_or(json!({}));
        if bridge {
            bridge_method(&svc, cid, &sender, id, &method, params, &pid);
        } else {
            control_method(&svc, cid, &sender, id, &method, params).await;
        }
    }
    // the connection has gone
    sender.close();
    let _ = writer;
    let mut c = svc.lock();
    let info = c.conns.remove(&cid);
    if let Some(info) = info {
        if let Some(att) = info.attachment {
            svc.detach(&mut c, &att, "itself");
        }
        if info.subscribed == Some(true) && !super::Service::shows_asks(&c) {
            svc.asks_handed_back(&mut c);
        }
    }
    // calls of this connection still waiting are given up
    let keys: Vec<u64> = c.calls.iter().filter(|(_, e)| e.conn == cid).map(|(k, _)| *k).collect();
    for k in keys {
        if let Some(e) = c.calls.get(&k) {
            let req = e.req.clone();
            calls::cancel(&mut c, cid, &req);
        }
    }
}

const BRIDGE_METHODS: &[&str] = &["ow/attach", "ow/call", "ow/read", "ow/cancel"];
const CONTROL_METHODS: &[&str] = &[
    "ow/status", "ow/worlds", "ow/hold", "ow/drop", "ow/reread", "ow/attachments", "ow/disconnect", "ow/answer",
    "ow/allow/list", "ow/allow/reset", "ow/record", "ow/problems", "ow/subscribe", "ow/stop", "ow/start", "ow/quit",
    "ow/connect", "ow/unconnect", "ow/connect/status", "ow/setup",
];

fn opt_str(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

fn bridge_method(svc: &Svc, cid: u64, sender: &Sender, id: Value, method: &str, p: Value, pid: &Value) {
    if CONTROL_METHODS.contains(&method) || method == "ow/hello" {
        sender.send(err(&id, "bad_request", "That method is not for a bridge."));
        return;
    }
    if !BRIDGE_METHODS.contains(&method) {
        sender.send(err(&id, "method_not_found", "Unknown method."));
        return;
    }
    match method {
        "ow/attach" => {
            let cl = &p["client"];
            let mut c = svc.lock();
            if !c.on {
                sender.send(err(&id, "stopped", "OnlyWorlds is stopped."));
                return;
            }
            // a second attach on the connection ends the first; its calls in flight move over
            let (name, title, version) = (opt_str(&cl["name"]), opt_str(&cl["title"]), opt_str(&cl["version"]));
            let a = match c.conns.get(&cid).and_then(|x| x.attachment.clone()) {
                Some(old) => svc.reattach(&mut c, cid, &old, name, title, version, pid.clone()),
                None => svc.attach(&mut c, cid, name, title, version, pid.clone()),
            };
            sender.send(ok(&id, json!({"attachment": a})));
        }
        "ow/cancel" => {
            let mut c = svc.lock();
            calls::cancel(&mut c, cid, &p["id"]);
        }
        "ow/call" | "ow/read" => {
            let deadline = p["deadline"].as_str().and_then(crate::util::parse_iso);
            let is_call = method == "ow/call";
            let tool = if is_call { p["tool"].as_str().map(str::to_string) } else { None };
            let uri = if is_call { None } else { p["uri"].as_str().map(str::to_string) };
            let (Some(deadline), true) = (deadline, tool.is_some() || uri.is_some()) else {
                sender.send(err(&id, "bad_request", "A call needs its tool (or uri) and its deadline."));
                return;
            };
            let arguments = if is_call {
                match &p["arguments"] {
                    Value::Null => None,
                    v => Some(v.clone()),
                }
            } else {
                None
            };
            let mut c = svc.lock();
            let Some(att) = c.conns.get(&cid).and_then(|x| x.attachment.clone()) else {
                sender.send(err(&id, "bad_request", "ow/call before ow/attach."));
                return;
            };
            let req = CallReq { conn: cid, req: id, att, tool, uri, arguments, deadline };
            let key = calls::arrive(svc, &mut c, &req);
            let task = tokio::spawn(calls::run(svc.clone(), key, req));
            if let Some(e) = c.calls.get_mut(&key) {
                e.abort = Some(task.abort_handle());
            }
        }
        _ => {}
    }
}

async fn control_method(svc: &Svc, cid: u64, sender: &Sender, id: Value, method: &str, p: Value) {
    if BRIDGE_METHODS.contains(&method) || method == "ow/hello" {
        sender.send(err(&id, "bad_request", "That method is not for a control client."));
        return;
    }
    if !CONTROL_METHODS.contains(&method) {
        sender.send(err(&id, "method_not_found", "Unknown method."));
        return;
    }
    let reply = match method {
        "ow/status" => {
            let c = svc.lock();
            ok(&id, status_json(svc, &c))
        }
        "ow/worlds" => {
            let c = svc.lock();
            let ws: Vec<Value> = c.listed().map(|w| c.w_json(w)).collect();
            ok(&id, json!({"worlds": ws}))
        }
        "ow/hold" => {
            let Some(folder) = p["folder"].as_str() else { return send(sender, err(&id, "bad_request", "hold needs a folder")) };
            let svc2 = svc.clone();
            let folder = folder.to_string();
            let s2 = sender.clone();
            // a hold waits for its first snapshot: it holds up no other request on this connection
            tokio::spawn(async move {
                let r = worlds::hold(&svc2, &folder).await;
                s2.send(match r {
                    Ok(w) => ok(&id, json!({"world": w})),
                    Err((code, m)) => err(&id, code, &m),
                });
            });
            return;
        }
        "ow/drop" => match p["world"].as_str() {
            None => err(&id, "bad_request", "drop needs a world"),
            Some(w) => match worlds::drop_world(svc, w) {
                Ok(()) => ok(&id, json!({})),
                Err((code, m)) => err(&id, code, &m),
            },
        },
        "ow/reread" => match p["world"].as_str() {
            None => err(&id, "bad_request", "reread needs a world"),
            Some(w) => {
                let c = svc.lock();
                if !c.on {
                    err(&id, "stopped", "OnlyWorlds is stopped.")
                } else {
                    match c.by_id(w) {
                        None => err(&id, "unknown_world", "No held world has that id."),
                        Some(w) => {
                            if let Some(t) = &w.worker {
                                let _ = t.send(worlds::Cmd::Reread);
                            }
                            ok(&id, json!({}))
                        }
                    }
                }
            }
        },
        "ow/attachments" => {
            let c = svc.lock();
            let a: Vec<Value> = c.attachments.iter().map(|a| c.a_json(a)).collect();
            ok(&id, json!({"attachments": a}))
        }
        "ow/disconnect" => {
            let Some(a) = p["attachment"].as_str() else { return send(sender, err(&id, "bad_request", "disconnect needs an attachment")) };
            let mut c = svc.lock();
            match c.att(a).map(|x| x.conn) {
                None => err(&id, "unknown_attachment", "No such attachment."),
                Some(conn) => {
                    svc.detach(&mut c, a, "person");
                    if let Some(ci) = c.conns.get(&conn) {
                        ci.sender.close();
                        let _ = ci.kill.send(true);
                    }
                    ok(&id, json!({}))
                }
            }
        }
        "ow/answer" => {
            let (Some(q), Some(a)) = (p["question"].as_str(), p["answer"].as_str()) else {
                return send(sender, err(&id, "bad_request", "answer needs a question and an answer"));
            };
            let mut c = svc.lock();
            match svc.answer(&mut c, q, a, "person") {
                Ok(()) => ok(&id, json!({})),
                Err(code) => err(&id, code, "The answer was not taken."),
            }
        }
        "ow/allow/list" => {
            let c = svc.lock();
            ok(&id, json!({"always": c.always_json()}))
        }
        "ow/allow/reset" => {
            let name = p.get("name").and_then(Value::as_str).map(str::to_string);
            let world = p.get("world").and_then(Value::as_str).map(str::to_string);
            if world.is_some() && name.is_none() {
                return send(sender, err(&id, "bad_request", "A world is given only with a name."));
            }
            let mut c = svc.lock();
            let kept: Vec<crate::kept::AlwaysEntry> = c
                .always
                .iter()
                .filter(|e| match (&name, &world) {
                    (None, _) => false,
                    (Some(n), None) => &e.name != n,
                    (Some(n), Some(w)) => !(&e.name == n && e.world.eq_ignore_ascii_case(w)),
                })
                .cloned()
                .collect();
            // written before it is answered; a write that fails changes nothing (gate 1, P-S3)
            if svc.kept.save(crate::paths::ALLOW, &crate::kept::AllowList { always: kept.clone() }).is_err() {
                return send(sender, err(&id, "write_failed", "The allow list could not be written; nothing was reset."));
            }
            c.always = kept;
            // a moved call's grant from a name and world this reset reaches is taken back (gate 2, G2-S2)
            let ids: std::collections::HashMap<crate::service::WKey, String> = c.worlds.iter().filter_map(|w| c.world_id(w.key).map(|id| (w.key, id))).collect();
            svc.take_back_grants(&mut c, |k, w| match (k, &name, &world) {
                (_, None, _) => true,
                (crate::service::NameKey::Named(n), Some(rn), None) => n == rn,
                (crate::service::NameKey::Named(n), Some(rn), Some(rw)) => n == rn && ids.get(&w).map(|id| id.eq_ignore_ascii_case(rw)).unwrap_or(false),
                _ => false,
            });
            let v = c.always_json();
            c.emit(json!({"kind": "allow", "always": v}));
            let atts: Vec<String> = c.attachments.iter().map(|a| a.id.clone()).collect();
            for a in atts {
                c.emit_att(&a);
            }
            svc.poke();
            ok(&id, json!({}))
        }
        "ow/record" => {
            let limit = match p.get("limit") {
                None | Some(Value::Null) => Some(100),
                Some(v) => v.as_u64().filter(|n| (1..=500).contains(n)).map(|n| n as usize),
            };
            let before = match p.get("before") {
                None | Some(Value::Null) => Some(None),
                Some(v) => v.as_u64().map(Some),
            };
            match (limit, before) {
                (Some(limit), Some(before)) => {
                    let c = svc.lock();
                    let wkey = match p.get("world").and_then(Value::as_str) {
                        None => Ok(None),
                        Some(w) => c.by_id(w).map(|w| Some(w.key)).ok_or(()),
                    };
                    match wkey {
                        Err(()) => err(&id, "unknown_world", "No held world has that id."),
                        Ok(k) => {
                            let (lines, more) = c.record.read(k, before, limit);
                            ok(&id, json!({"lines": lines, "more": more}))
                        }
                    }
                }
                _ => err(&id, "bad_request", "limit is 1 to 500; before is a line number."),
            }
        }
        "ow/problems" => {
            let c = svc.lock();
            match p.get("world").and_then(Value::as_str) {
                None => ok(&id, json!({"problems": c.problem_lines(None)})),
                Some(w) => match c.by_id(w) {
                    None => err(&id, "unknown_world", "No held world has that id."),
                    Some(w) => {
                        let k = w.key;
                        ok(&id, json!({"problems": c.problem_lines(Some(k))}))
                    }
                },
            }
        }
        "ow/subscribe" => {
            let asks = p["asks"].as_bool().unwrap_or(false);
            let mut c = svc.lock();
            let snap = json!({
                "state": c.state_str(), "started": svc.started,
                "worlds": c.listed().map(|w| c.w_json(w)).collect::<Vec<_>>(),
                "attachments": c.attachments.iter().map(|a| c.a_json(a)).collect::<Vec<_>>(),
                "questions": c.questions.iter().map(|q| c.q_json(q)).collect::<Vec<_>>(),
                "always": c.always_json(),
                "last": c.record.last(),
            });
            // the snapshot is sent before any event after it: both go through this connection's one queue
            sender.send(ok(&id, snap));
            if let Some(ci) = c.conns.get_mut(&cid) {
                ci.subscribed = Some(asks);
            }
            return;
        }
        "ow/stop" => match svc.stop() {
            Ok(()) => ok(&id, json!({})),
            Err(code) => err(&id, code, "The stopped state could not be written; the service is still on."),
        },
        "ow/start" => match svc.start() {
            Ok(()) => ok(&id, json!({})),
            Err(code) => err(&id, code, "The state could not be written; the service is still stopped."),
        },
        "ow/quit" => {
            sender.send(ok(&id, json!({})));
            svc.quit();
            return;
        }
        "ow/connect" | "ow/unconnect" => {
            let Some(client) = p["client"].as_str().map(str::to_string) else {
                return send(sender, err(&id, "bad_request", "connect needs a client"));
            };
            let unconnect = method == "ow/unconnect";
            let env = crate::connect::Env::for_service(&svc.sw, &svc.data_dir);
            // an AI app's command can take 30 s: it holds up no other request on this connection,
            // a Stop or a Quit included (§2b; gate 1, P-M3)
            let s2 = sender.clone();
            tokio::spawn(async move {
                let r = tokio::task::spawn_blocking(move || crate::connect::run(&env, &client, unconnect)).await;
                s2.send(match r {
                    Ok(Ok(v)) => ok(&id, v),
                    Ok(Err(e)) => match &e.where_ {
                        Some(w) => err_where(&id, e.code, &e.message, w),
                        None => err(&id, e.code, &e.message),
                    },
                    Err(_) => err(&id, "write_failed", "The connect task failed."),
                });
            });
            return;
        }
        "ow/connect/status" => {
            let env = crate::connect::Env::for_service(&svc.sw, &svc.data_dir);
            let s2 = sender.clone();
            tokio::spawn(async move {
                let r = tokio::task::spawn_blocking(move || crate::connect::status(&env)).await;
                s2.send(match r {
                    Ok(v) => ok(&id, v),
                    Err(_) => err(&id, "write_failed", "The status task failed."),
                });
            });
            return;
        }
        "ow/setup" => ok(&id, crate::connect::setup()),
        _ => err(&id, "method_not_found", "Unknown method."),
    };
    sender.send(reply);
}

fn send(sender: &Sender, s: String) {
    sender.send(s);
}
