//! The bundle job's checks that run anywhere (its §6), over the stand-in for the pipe:
//! - B5: a bridge of another version than the service it finds says it is old, in both forms of
//!   MCP, sends nothing past its hello, and a bridge of the service's own version attaches as before;
//! - B11: S1 against the new key (4.237.0) passes in both forms; against the 4.227.1 control it
//!   fails, on exactly the calls whose answers moved between the two keys.

use crate::switches::Ask;
use crate::tests_anywhere::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// The bundle job's §8.3, letter for letter.
pub const UPDATED: &str = "OnlyWorlds was updated on this computer, so nothing was read. The person can close this AI app and open it again to use the new version.";
/// A version no build is ever given.
const OLD: &str = "0.0.1-old";

fn is_updated_tool_result(r: &Value) -> Result<(), String> {
    let res = &r["result"];
    if res["isError"] != json!(true) || res["content"] != json!([{"type": "text", "text": UPDATED}]) {
        return Err(format!("not the updated sentence as a tool error: {r}"));
    }
    Ok(())
}

fn is_updated_read_error(r: &Value) -> Result<(), String> {
    let e = &r["error"];
    if e["code"] != json!(-32000) || e["message"] != json!(UPDATED) || e["data"]["code"] != json!("updated") {
        return Err(format!("not the updated read error: {r}"));
    }
    Ok(())
}

/// Every line of the record the service holds, the world's and the no-world lines together.
async fn record(c: &mut Control, world: &str) -> Vec<Value> {
    let r = c.call("ow/record", json!({"world": world, "limit": 500})).await;
    r["lines"].as_array().unwrap().clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn b5_an_old_bridge_says_it_is_old_and_sends_nothing_past_its_hello() {
    let rig = Rig::new("b5", Some(Ask::Always));
    let w = rig.world("practice");
    let mut c = rig.control().await;
    let world = c.hold(&w).await;
    let wid = world["id"].as_str().unwrap().to_string();
    let lines_before = record(&mut c, &wid).await.len();

    let mut old = Mcp::start_as(&rig.stand, OLD);
    old.init("b5-old").await;
    // the older form: a tool call, a resource read
    let t = Instant::now();
    let r = old.tool("list_worlds", json!({})).await;
    assert!(t.elapsed() < Duration::from_secs(10), "inside 10 s: {:?}", t.elapsed());
    is_updated_tool_result(&r).unwrap();
    is_updated_read_error(&old.request("resources/read", json!({"uri": format!("onlyworlds://world/{wid}")})).await).unwrap();
    // the current form: the same, with its envelope
    let t = Instant::now();
    let r = old.request("tools/call", json!({"name": "list_worlds", "arguments": {}, "_meta": current_meta(Some("b5-current"))})).await;
    assert!(t.elapsed() < Duration::from_secs(10), "inside 10 s: {:?}", t.elapsed());
    is_updated_tool_result(&r).unwrap();
    assert_eq!(r["result"]["resultType"], "complete", "{r}");
    let r = old.request("resources/read", json!({"uri": format!("onlyworlds://world/{wid}"), "_meta": current_meta(Some("b5-current"))})).await;
    is_updated_read_error(&r).unwrap();
    // what the bridge carries is still answered
    let r = old.request("tools/list", json!({})).await;
    assert!(r["result"]["tools"].as_array().map(|t| !t.is_empty()).unwrap_or(false), "tools/list answered: {r}");
    assert!(old.request("ping", json!({})).await.get("result").is_some());
    // a look every 500 ms here: some looks have come and gone, and each said hello only
    tokio::time::sleep(Duration::from_millis(1500)).await;
    is_updated_tool_result(&old.tool("list_worlds", json!({})).await).unwrap();

    // the service: no attachment of it, no `connected` line, no read from it
    let a = c.call("ow/attachments", json!({})).await;
    assert_eq!(a["attachments"], json!([]), "the old bridge attached: {a}");
    // no bridge but the old one has come yet: the whole record holds no connection and no read
    let lines = record(&mut c, &wid).await;
    assert!(lines.len() >= lines_before);
    assert!(lines.iter().all(|l| !(l["kind"] == "connection" && l["what"] == "connected") && l["kind"] != "read"), "the record holds the old bridge: {lines:#?}");

    // a bridge of the service's own version attaches and reads as before
    let mut same = rig.bridge();
    same.init("b5-same").await;
    let r = same.tool("list_worlds", json!({})).await;
    assert_ne!(r["result"]["isError"], json!(true), "{r}");
    assert!(r["result"]["content"][0]["text"].as_str().unwrap_or("").contains(&wid), "{r}");
    let a = c.call("ow/attachments", json!({})).await;
    assert_eq!(a["attachments"].as_array().unwrap().len(), 1, "{a}");
    // and the old one still refuses, beside it
    is_updated_tool_result(&old.tool("list_worlds", json!({})).await).unwrap();
}

#[cfg(test)]
mod b11 {
    use super::*;

    /// The labels of the calls whose answers differ between the two keys, as JSON values.
    fn moved() -> Vec<String> {
        let read = |f: &str| -> Value { serde_json::from_str(&std::fs::read_to_string(fixtures().join(f)).unwrap()).unwrap() };
        let (a, b) = (read("s1-calls.json"), read("s1-calls-4.227.1.json"));
        let (a, b) = (a["calls"].as_array().unwrap().clone(), b["calls"].as_array().unwrap().clone());
        assert_eq!(a.len(), b.len());
        a.iter().zip(&b).filter(|(x, y)| json_eq(x, y, "$").is_err()).map(|(x, _)| x["label"].as_str().unwrap().to_string()).collect()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn b11_s1_new_key_passes_and_the_control_fails_where_answers_moved() {
        let moved = moved();
        assert!(!moved.is_empty(), "the two keys differ");
        let rig = Rig::new("b11", Some(Ask::Always));
        let w = rig.world("practice");
        let mut c = rig.control().await;
        assert_eq!(c.hold(&w).await["state"], "ready");
        for current in [false, true] {
            let mut m = rig.bridge();
            if !current {
                m.init("s1").await;
            }
            let bad = run_s1(&mut m, current).await;
            assert!(bad.is_empty(), "new key, current={current}: {} calls differ:\n{}", bad.len(), bad.join("\n"));
            let mut m = rig.bridge();
            if !current {
                m.init("s1").await;
            }
            let bad = run_s1_with(&mut m, current, "s1-calls-4.227.1.json").await;
            let labels: Vec<String> = bad.iter().map(|b| b.split(": ").next().unwrap().to_string()).collect();
            assert_eq!(labels, moved, "the control, current={current}, fails on the moved calls and no other:\n{}", bad.join("\n"));
        }
    }
}
