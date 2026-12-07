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

/// Gate 1, B-S3: two writers at once never share one temporary file. Another writer's temporary
/// file, under the name a shared scheme would give it, held open with no sharing, does not stop a save.
#[cfg(windows)]
#[test]
fn g1_b_s3_a_kept_file_save_beside_another_writers_temporary_file() {
    use std::os::windows::fs::OpenOptionsExt;
    let d = temp("keptpid");
    let k = crate::kept::Kept { dir: d.clone(), pause: vec![] };
    let other = d.join("reconnect.json.tmp");
    let _held = std::fs::OpenOptions::new().write(true).create(true).share_mode(0).open(&other).unwrap();
    k.save("reconnect.json", &json!({"clients": [], "service_running": false, "written": "2026-12-07T00:00:00.000Z"}))
        .expect("written beside another writer's temporary file");
    let back: Value = serde_json::from_slice(&std::fs::read(d.join("reconnect.json")).unwrap()).unwrap();
    assert_eq!(back["clients"], json!([]));
}

/// Two access lists in SDDL compared by value (the runner's first run, R2): each entry's SID, an
/// alias (`LA`, `SY`) or a SID string, turned into a SID and read back as its full string form.
#[cfg(windows)]
pub fn same_dacl(a: &str, b: &str) -> bool {
    /// The DACL's header (`D:P`) and each entry, its SID in its full string form.
    fn read(s: &str) -> Option<(String, Vec<String>)> {
        let head = s.split('(').next()?.to_string();
        let mut aces = vec![];
        for ace in s.split('(').skip(1) {
            let ace = ace.strip_suffix(')')?;
            let mut f: Vec<&str> = ace.split(';').collect();
            if f.len() != 6 {
                return None;
            }
            let sid = sid_string_of(f[5])?;
            f.pop();
            aces.push(format!("{};{sid}", f.join(";")));
        }
        Some((head, aces))
    }
    match (read(a), read(b)) {
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

#[cfg(windows)]
#[test]
fn r2_an_access_list_s_sid_compared_by_value() {
    // a well-known alias and its SID
    assert!(same_dacl("D:P(A;;FA;;;SY)", "D:P(A;;FA;;;S-1-5-18)"), "SY is S-1-5-18");
    // the built-in administrator (relative id 500), written `LA` by the string form, as on the runner
    let la = crate::tests_bundle::sid_string_of("LA").expect("LA resolves on this machine");
    assert!(la.starts_with("S-1-5-21-") && la.ends_with("-500"), "{la}");
    assert!(same_dacl("D:P(A;;FA;;;LA)", &format!("D:P(A;;FA;;;{la})")));
    // and what differs still differs
    assert!(!same_dacl("D:P(A;;FA;;;SY)", "D:P(A;;FA;;;BA)"));
    assert!(!same_dacl("D:P(A;;FA;;;SY)", "D:P(A;;FR;;;SY)"));
    assert!(!same_dacl("D:P(A;;FA;;;SY)", "D:(A;;FA;;;SY)"));
}

/// A SID's full string form from an alias or a SID string (`ConvertStringSidToSidW`, then back).
#[cfg(windows)]
pub fn sid_string_of(s: &str) -> Option<String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::{ConvertSidToStringSidW, ConvertStringSidToSidW};
    let w: Vec<u16> = s.encode_utf16().chain(std::iter::once(0)).collect();
    let mut sid: *mut std::ffi::c_void = std::ptr::null_mut();
    unsafe {
        if ConvertStringSidToSidW(w.as_ptr(), &mut sid) == 0 {
            return None;
        }
        let mut out: *mut u16 = std::ptr::null_mut();
        let ok = ConvertSidToStringSidW(sid, &mut out) != 0;
        LocalFree(sid as _);
        if !ok {
            return None;
        }
        let mut n = 0;
        while *out.add(n) != 0 {
            n += 1;
        }
        let r = String::from_utf16_lossy(std::slice::from_raw_parts(out, n));
        LocalFree(out as _);
        Some(r)
    }
}

/// The owner's rulings after the runner's first run, 2: std::fs::remove_dir_all (which clears every
/// cargo test's sandbox in tests_anywhere::temp, where a failed g2_m1 once left a mount point) takes a
/// junction spelled by its volume GUID path, as g2_m1 makes it, as the link alone: what it points at
/// stays. The target here is a scratch folder of the test's own, never a volume's root.
#[cfg(windows)]
#[test]
fn rr2_remove_dir_all_takes_a_volume_junction_as_a_link() {
    let d = temp("rr2");
    let d = crate::paths::plain(&std::fs::canonicalize(&d).unwrap());
    let target = d.join("target");
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("kept.txt"), b"kept").unwrap();
    // the volume GUID spelling of the target, as g2_m1's by_volume makes it
    let s = target.display().to_string();
    let root = format!("{}\\", &s[..2]);
    let o = std::process::Command::new("mountvol").args([&root, "/L"]).output().unwrap();
    let vol = String::from_utf8_lossy(&o.stdout).trim().to_string();
    assert!(vol.starts_with(r"\\?\Volume{"), "mountvol: {vol}");
    let by_volume = format!("{vol}{}", &s[3..]);
    let gone = d.join("gone");
    let link = gone.join("inner").join("mnt");
    std::fs::create_dir_all(link.parent().unwrap()).unwrap();
    let m = std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J", &link.display().to_string(), &by_volume]).output().unwrap();
    assert!(m.status.success(), "mklink /J: {}", String::from_utf8_lossy(&m.stdout));
    assert_eq!(std::fs::read(link.join("kept.txt")).unwrap(), b"kept", "the junction reads through to the target");
    std::fs::remove_dir_all(&gone).unwrap();
    assert!(!gone.exists(), "the folder and its link are gone");
    assert_eq!(std::fs::read(target.join("kept.txt")).unwrap(), b"kept", "what the junction pointed at stays");
}
