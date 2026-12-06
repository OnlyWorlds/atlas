//! A tool call or a resource read that reaches the service (spec §2j, §2k, §8.5, §8.6): which world
//! it means, whether it may read it (the question), waiting inside its deadline, passing it to the
//! tool layer, and its line in the record.

use super::node::NodeErr;
use super::{CallEntry, Core, Session, Stage, Svc, WKey, WState};
use crate::sentences::{self, S};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime};

/// The three tools that never mean a world (§2j); `list_worlds` neither.
const NO_WORLD_TOOLS: &[&str] = &["list_element_types", "get_element_schema", "search_schema", "list_worlds"];

/// What the program carries from the tool layer (§2e): taken at build time.
pub fn lists() -> &'static Value {
    static L: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    L.get_or_init(|| serde_json::from_str(include_str!(env!("OW_LISTS_JSON"))).expect("lists.json"))
}

fn listed_tool(name: &str) -> bool {
    lists()["tools"].as_array().map(|a| a.iter().any(|t| t["name"] == name)).unwrap_or(false)
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Means {
    NoWorld,
    World,
    /// Not listed by the tool layer: it refuses in its own words.
    Unlisted,
}

fn means_tool(tool: &str) -> Means {
    if NO_WORLD_TOOLS.contains(&tool) {
        Means::NoWorld
    } else if listed_tool(tool) {
        Means::World
    } else {
        Means::Unlisted
    }
}

fn means_uri(uri: &str) -> Means {
    if uri == "onlyworlds://schema" || uri.starts_with("onlyworlds://schema/") {
        Means::NoWorld
    } else if uri == "onlyworlds://world" || uri.starts_with("onlyworlds://element/") {
        Means::World
    } else {
        Means::Unlisted
    }
}

/// The world a call names, as §2j and §8.7 decide it for the record (decided when it arrives).
pub fn line_world(c: &Core, args: Option<&Value>) -> Option<WKey> {
    match args.and_then(|a| a.get("world")) {
        Some(Value::String(id)) => c.by_id(id).map(|w| w.key),
        Some(_) => None,
        None => {
            let mut it = c.listed();
            match (it.next(), it.next()) {
                (Some(w), None) => Some(w.key),
                _ => None,
            }
        }
    }
}

/// Whether an attachment may read a world: Some(true) allowed, Some(false) not now, None undecided
/// (and None for an attachment that is gone).
pub fn allowed(c: &Core, att: &str, w: WKey) -> Option<bool> {
    let a = c.att(att)?;
    if let (super::NameKey::Named(n), Some(id)) = (a.key(), c.world_id(w)) {
        if c.always_has(&n, &id) {
            return Some(true);
        }
    }
    match a.session.get(&w) {
        Some(Session::Once) => Some(true),
        Some(Session::NotNow) => Some(false),
        None => None,
    }
}

enum Step {
    Pass(Option<WKey>),
    Say(S, Option<WKey>),
    Wait(WKey),
}

/// One look at a call: pass it, answer it, or wait (asking the question when it must). `granted`:
/// the world it may read whatever its attachment (kept over a name change, gate 1, P-M1).
fn decide(svc: &Svc, c: &mut Core, att: &str, granted: Option<WKey>, means: Means, args: Option<&Value>) -> Step {
    if means != Means::World {
        return Step::Pass(None);
    }
    let w = match args.and_then(|a| a.get("world")) {
        Some(Value::String(id)) => match c.by_id(id) {
            Some(w) => w.key,
            None => return Step::Pass(None),
        },
        Some(_) => return Step::Pass(None),
        None => {
            let held: Vec<(WKey, WState)> = c.listed().map(|w| (w.key, w.state)).collect();
            match held.len() {
                0 => return Step::Pass(None),
                1 => held[0].0,
                _ => {
                    if held.iter().all(|(_, s)| *s == WState::Ready) {
                        return Step::Pass(None);
                    }
                    return Step::Say(S::NameAWorld, None);
                }
            }
        }
    };
    let state = c.world(w).map(|x| x.state).unwrap_or(WState::Missing);
    match state {
        WState::Missing => return Step::Say(S::Missing, Some(w)),
        WState::Unreadable => return Step::Say(S::Unreadable, Some(w)),
        WState::Stopped => return Step::Say(S::Stopped, Some(w)),
        _ => {}
    }
    let may = if granted == Some(w) { Some(true) } else { allowed(c, att, w) };
    match may {
        Some(false) => Step::Say(S::NotNow, Some(w)),
        Some(true) => {
            if state == WState::Ready {
                Step::Pass(Some(w))
            } else {
                Step::Wait(w)
            }
        }
        None => match svc.ask(c, att, w) {
            Some(_) => Step::Wait(w),
            // the attachment is gone: as §2c ends a call that waited on a question
            None => Step::Say(S::Asking, Some(w)),
        },
    }
}

pub struct CallReq {
    pub conn: u64,
    pub req: Value,
    pub att: String,
    pub tool: Option<String>,
    pub uri: Option<String>,
    pub arguments: Option<Value>,
    pub deadline: SystemTime,
}

/// Makes the call's line and its entry; returns the entry's key.
pub fn arrive(svc: &Svc, c: &mut Core, r: &CallReq) -> u64 {
    let key = svc.next_id();
    let wkey = line_world(c, r.arguments.as_ref());
    let (name, shown) = c.att(&r.att).map(|a| (a.name.clone(), a.shown())).unwrap_or((None, "An unnamed program".into()));
    let line = c.line(
        wkey,
        "read",
        json!({
            "attachment": r.att, "name": name, "shown": shown,
            "tool": r.tool, "arguments": r.arguments, "uri": r.uri, "answered": null,
        }),
    );
    c.calls.insert(
        key,
        CallEntry {
            conn: r.conn,
            req: r.req.clone(),
            att: r.att.clone(),
            wkey,
            decided: None,
            line,
            is_read: r.uri.is_some(),
            stage: Stage::Waiting,
            granted: None,
            granted_from: None,
            abort: None,
            tool: r.tool.clone(),
            uri: r.uri.clone(),
        },
    );
    key
}

/// The call's task.
pub async fn run(svc: Svc, key: u64, r: CallReq) {
    let means = match (&r.tool, &r.uri) {
        (Some(t), _) => means_tool(t),
        (None, Some(u)) => means_uri(u),
        _ => Means::Unlisted,
    };
    // the service answers a little before the bridge's own deadline, so its answer arrives in time
    let deadline = r.deadline.checked_sub(Duration::from_millis(250)).unwrap_or(r.deadline);
    let mut changed = svc.changed.subscribe();
    loop {
        // one look, under the lock
        let step = {
            let mut c = svc.lock();
            // the call's attachment now: a name change moves it to the new one
            let Some((att, granted)) = c.calls.get(&key).map(|e| (e.att.clone(), e.granted)) else { return };
            let s = decide(&svc, &mut c, &att, granted, means, r.arguments.as_ref());
            if let Some(e) = c.calls.get_mut(&key) {
                e.decided = match &s {
                    Step::Pass(w) => *w,
                    Step::Say(_, w) => *w,
                    Step::Wait(w) => Some(*w),
                };
            }
            match s {
                Step::Say(sen, _) => {
                    finish_sentence(&svc, &mut c, key, sen);
                    return;
                }
                Step::Pass(w) => {
                    // passed on: sent to the child now, under the lock, after any tools it needs
                    match svc.node_for_call(&mut c) {
                        None => Err(()),
                        Some(child) => {
                            if let Some(e) = c.calls.get_mut(&key) {
                                e.stage = Stage::Passed;
                            }
                            if let Some(w) = w {
                                mark_reading(&mut c, &att, w, 1);
                            }
                            let rx = match (&r.tool, &r.uri) {
                                (Some(t), _) => child.send("call", json!({"tool": t, "arguments": r.arguments})),
                                (None, Some(u)) => child.send("read", json!({"uri": u})),
                                _ => child.send("call", json!({"tool": "", "arguments": null})),
                            };
                            Ok((rx, w, att))
                        }
                    }
                }
                Step::Wait(_) => Err(()),
            }
        };
        match step {
            Ok((rx, w, att)) => {
                let left = crate::util::until(deadline);
                let res = tokio::time::timeout(left, rx).await;
                let mut c = svc.lock();
                if let Some(w) = w {
                    mark_reading(&mut c, &att, w, -1);
                }
                match res {
                    Err(_) => {
                        finish_sentence(&svc, &mut c, key, S::Deadline);
                        return;
                    }
                    Ok(Err(_)) | Ok(Ok(Err(NodeErr::Ended))) => {
                        finish_sentence(&svc, &mut c, key, S::NodeEnded);
                        return;
                    }
                    Ok(Ok(Err(NodeErr::Restarted))) => {
                        // the service's own restart: wait through it, inside the deadline
                        if let Some(e) = c.calls.get_mut(&key) {
                            e.stage = Stage::Waiting;
                        }
                    }
                    Ok(Ok(Err(NodeErr::Failed(_)))) => {
                        finish_sentence(&svc, &mut c, key, S::NodeEnded);
                        return;
                    }
                    Ok(Ok(Ok(v))) => {
                        svc.node_answered(&mut c);
                        finish_result(&mut c, key, v);
                        return;
                    }
                }
            }
            Err(()) => {}
        }
        // wait for something to change, or for the deadline
        let left = crate::util::until(deadline);
        if !left.is_zero() {
            let _ = tokio::time::timeout(left.min(Duration::from_secs(1)), changed.changed()).await;
        }
        if crate::util::until(deadline).is_zero() {
            let mut c = svc.lock();
            let Some(e) = c.calls.get(&key) else { return };
            // the sentence follows the state at the deadline (gate 1, P-N2)
            let sen = match e.decided {
                Some(w) => {
                    let key_name = c.att(&e.att).map(|a| a.key());
                    let open = key_name.map(|k| c.questions.iter().any(|q| q.key == k && q.world == w)).unwrap_or(false);
                    if open {
                        S::Asking
                    } else {
                        match c.world(w).map(|x| x.state) {
                            Some(WState::Reading) => S::Reading,
                            Some(WState::Missing) | None => S::Missing,
                            Some(WState::Unreadable) => S::Unreadable,
                            Some(WState::Stopped) => S::Stopped,
                            // ready, allowed, and still not passed on: it waited on the reader
                            Some(WState::Ready) => S::Deadline,
                        }
                    }
                }
                None => S::Deadline,
            };
            finish_sentence(&svc, &mut c, key, sen);
            return;
        }
    }
}

fn mark_reading(c: &mut Core, att: &str, w: WKey, d: i64) {
    let changed = if let Some(a) = c.att_mut(att) {
        let e = a.reading.entry(w).or_insert(0);
        let before = *e > 0;
        *e = (*e as i64 + d).max(0) as usize;
        if !a.worlds.contains(&w) {
            a.worlds.push(w);
        }
        before != (*e > 0)
    } else {
        false
    };
    if changed {
        c.emit_att(att);
    }
}

fn names_of(c: &Core, w: Option<WKey>, att: &str) -> (String, String) {
    let shown = c.att(att).map(|a| a.shown()).unwrap_or_else(|| "An unnamed program".into());
    let wname = w.and_then(|k| c.world(k)).map(|x| crate::util::shown_text(&x.shown_name())).unwrap_or_default();
    (shown, wname)
}

/// Answers a call with one of §8.6's sentences, completes its line, and forgets it.
pub fn finish_sentence(_svc: &Svc, c: &mut Core, key: u64, s: S) {
    let Some(e) = c.calls.remove(&key) else { return };
    if let Some(a) = &e.abort {
        a.abort();
    }
    let (shown, wname) = names_of(c, e.decided, &e.att);
    let text = s.text(&shown, &wname);
    let msg = if e.is_read {
        json!({"jsonrpc": "2.0", "id": e.req, "error": sentences::read_error(s, &text)})
    } else {
        json!({"jsonrpc": "2.0", "id": e.req, "result": sentences::tool_error(&text)})
    };
    if let Some(ci) = c.conns.get(&e.conn) {
        ci.sender.send(msg.to_string());
    }
    complete_line(c, &e, json!({"at": crate::util::now_iso(), "refused": true, "text": cut(&text), "elements": null, "names": [], "more": 0}));
}

/// A cancelled call: given up, no answer sent; its line says refused with no text.
pub fn cancel(c: &mut Core, conn: u64, req: &Value) {
    let Some(key) = c.calls.iter().find(|(_, e)| e.conn == conn && &e.req == req).map(|(k, _)| *k) else { return };
    let Some(e) = c.calls.remove(&key) else { return };
    if let Some(a) = &e.abort {
        a.abort();
    }
    if e.stage == Stage::Passed {
        if let Some(w) = e.decided {
            mark_reading(c, &e.att, w, -1);
        }
    }
    complete_line(c, &e, json!({"at": crate::util::now_iso(), "refused": true, "text": null, "elements": null, "names": [], "more": 0}));
}

fn finish_result(c: &mut Core, key: u64, v: Value) {
    let Some(e) = c.calls.remove(&key) else { return };
    let (msg, answered) = if e.is_read {
        if let Some(t) = v.get("threw") {
            let code = t.get("code").and_then(Value::as_i64).unwrap_or(0);
            let code = if code == 0 { -32603 } else { code };
            let message = t.get("message").and_then(Value::as_str).unwrap_or("").to_string();
            (
                json!({"jsonrpc": "2.0", "id": e.req, "error": {"code": code, "message": message}}),
                json!({"at": crate::util::now_iso(), "refused": true, "text": cut(&message), "elements": null, "names": [], "more": 0}),
            )
        } else {
            let result = v.get("result").cloned().unwrap_or(Value::Null);
            let sum = summarize(None, e.uri.as_deref(), &result);
            (json!({"jsonrpc": "2.0", "id": e.req, "result": result}), sum)
        }
    } else {
        let result = v.get("result").cloned().unwrap_or(Value::Null);
        let sum = summarize(e.tool.as_deref(), None, &result);
        (json!({"jsonrpc": "2.0", "id": e.req, "result": result}), sum)
    };
    if let Some(ci) = c.conns.get(&e.conn) {
        ci.sender.send(msg.to_string());
    }
    complete_line(c, &e, answered);
}

fn complete_line(c: &mut Core, e: &CallEntry, answered: Value) {
    c.update_line(e.wkey, e.line, |l| {
        l.insert("answered".into(), answered);
    });
    if let Some(w) = e.wkey {
        let att = e.att.clone();
        let n = e.line;
        if let Some(a) = c.att_mut(&att) {
            a.last_read.insert(w, n);
        }
        c.emit_att(&att);
    }
}

fn cut(s: &str) -> String {
    s.chars().take(500).collect()
}

/// What a read line says of an answer (§8.7).
pub fn summarize(tool: Option<&str>, uri: Option<&str>, result: &Value) -> Value {
    let at = crate::util::now_iso();
    let is_error = result.get("isError").and_then(Value::as_bool).unwrap_or(false);
    if is_error {
        let text = result.pointer("/content/0/text").and_then(Value::as_str).unwrap_or("");
        return json!({"at": at, "refused": true, "text": cut(text), "elements": null, "names": [], "more": 0});
    }
    let body: Option<Value> = match result.get("structuredContent") {
        Some(v) if !v.is_null() => Some(v.clone()),
        _ => {
            let text = result
                .pointer("/content/0/text")
                .or_else(|| result.pointer("/contents/0/text"))
                .and_then(Value::as_str);
            text.and_then(|t| serde_json::from_str(t).ok())
        }
    };
    let name_of = |row: &Value| -> Value {
        match row.get("name") {
            Some(Value::String(s)) => json!(s),
            _ => row.get("id").cloned().unwrap_or(Value::Null),
        }
    };
    let rows = |key: &str| -> Option<(usize, Vec<Value>)> {
        let arr = body.as_ref()?.get(key)?.as_array()?;
        Some((arr.len(), arr.iter().take(10).map(name_of).collect()))
    };
    let got = match (tool, uri) {
        (Some("list_elements"), _) => rows("data"),
        (Some("search_elements"), _) => rows("results"),
        (Some("get_element"), _) => body.as_ref().map(|b| (1, vec![name_of(b)])),
        (None, Some(u)) if u.starts_with("onlyworlds://element/") => body.as_ref().map(|b| (1, vec![name_of(b)])),
        _ => None,
    };
    match got {
        Some((n, names)) => {
            let more = n.saturating_sub(names.len());
            json!({"at": at, "refused": false, "text": null, "elements": n, "names": names, "more": more})
        }
        None => json!({"at": at, "refused": false, "text": null, "elements": null, "names": [], "more": 0}),
    }
}
