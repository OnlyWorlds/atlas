//! The checks for gate 4's findings (G4-…, and gate 3's NARROWED cases it named) that run over the
//! stand-in pipe with the real Node child, as `tests_gate1` to `tests_gate3` do. Each is named after
//! its finding. (G4-S1's own check is gate 3's half-1 check, which now asserts both changes' lines.)

#[allow(unused_imports)]
use crate::switches::Ask;
#[allow(unused_imports)]
use crate::tests_anywhere::{Control, Rig};
#[allow(unused_imports)]
use crate::tests_gate3::{edit, record_text, whole_reads};
#[allow(unused_imports)]
use serde_json::{json, Value};
#[allow(unused_imports)]
use std::path::{Path, PathBuf};
#[allow(unused_imports)]
use std::time::Duration;

// ---- G4-S1 with gate 3's G3-S2 (a): snapshots apply in start order ------------------------------

#[cfg(windows)]
mod g4_s1 {
    use super::*;
    use crate::tests_gate1::{text, Door};
    use crate::tests_gate3::g3_s::{unreadable, Denied};

    const LINE: &str = "\"what\":\"changed\",\"element\":{\"type\":\"character\",\"id\":\"01a19e63-0a34-7473-920d-fb1661946b54\",\"name\":\"Admiral Fluffington Again\"";

    async fn served(a: &mut Door, name: &str, id: &str) -> bool {
        let list = a.call("search_elements", json!({"query": name}), 20_000);
        let v = a.wait(list).await;
        text(&v).contains(id)
    }

    /// What the run saw: the whole reads sent since the Reread when the problem cleared, the record
    /// then, and, once the edit's own line came (12 s at most), the record then and whether the edit
    /// was served at that moment.
    struct Seen {
        cleared: Option<u64>,
        at_clear: String,
        landed: Option<(Value, bool)>,
    }

    /// G2-S3's problem raised (`elements/zone` denied, three failed whole reads); the folder given
    /// back and Reread pressed, so a whole read runs that will succeed, its task held 1.5 s (the test
    /// switch); a character file edited 100 ms later makes a files snapshot chained on it, its task
    /// held `files_hold` ms (the test switch: the first files snapshot's) or not at all.
    async fn run(name: &str, files_hold: Option<u64>) -> Seen {
        let rig = Rig::with(name, Some(Ask::Always), |sw, _| {
            sw.whole_delay_ms = Some(1500);
            sw.snapshot_delay_ms = files_hold;
        });
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut a = Door::open(&rig.stand, Some(name)).await;
        let mut denied = Denied::new(&world.join("elements").join("zone"));
        c.call("ow/reread", json!({"world": wid})).await;
        let mut raised = false;
        for _ in 0..300 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_some() {
                raised = true;
                break;
            }
        }
        assert!(raised, "world_unreadable after three failed whole reads");
        denied.give_back();
        let before = whole_reads(&mut c).await;
        c.call("ow/reread", json!({"world": wid})).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        edit(&world.join("elements").join("character").join("admiral-fluffington--61946b54.json"), "Admiral Fluffington", "Admiral Fluffington Again");
        let mut cleared = None;
        for _ in 0..120 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_none() {
                cleared = Some(whole_reads(&mut c).await - before);
                break;
            }
        }
        let at_clear = record_text(&mut c, &wid).await;
        // the edit's line is written when its files snapshot is applied, which is after the whole
        // read's (start order), and may be a moment after the clear: it is waited for, with a limit
        // (leg 10, G4-S1 on the runner: the runner's red read the record at the clear)
        let mut landed = None;
        for _ in 0..120 {
            let rec = c.call("ow/record", json!({"world": wid, "limit": 500})).await;
            if rec.to_string().contains(LINE) {
                landed = Some((rec, served(&mut a, "Admiral Fluffington Again", "61946b54").await));
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        a.close();
        c.close();
        Seen { cleared, at_clear, landed }
    }

    /// The edit's change line comes after the problem's clearing, and the edit is served then.
    fn after_the_clear(seen: &Seen) {
        let (rec, served) = seen.landed.as_ref().unwrap_or_else(|| panic!("the edit's files snapshot applied, its line in the record within 12 s; at the clear: {}", seen.at_clear));
        assert!(*served, "the edit served when its line came (after the clear), not covered by the older whole read: {rec}");
        let lines = rec["lines"].as_array().unwrap();
        let cleared_at = lines.iter().find(|l| l["reason"] == "world_unreadable").and_then(|l| l["cleared_at"].as_str()).expect("world_unreadable's line, cleared").to_string();
        let edit = lines.iter().find(|l| l.to_string().contains(LINE)).unwrap();
        assert!(edit["at"].as_str().unwrap() >= cleared_at.as_str(), "the edit's line after the clear (start order): {rec}");
    }

    /// G3-S2 (a). The files snapshot answers first and is held for the whole read: the whole read
    /// still applies, in its turn, and clears the problem: it is cleared while that whole read is the
    /// only one sent since the Reread. The edit is applied after it and served.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_whole_read_overtaken_by_its_chained_snapshot_still_clears_world_unreadable() {
        let seen = run("g4s1a", None).await;
        assert_eq!(seen.cleared, Some(1), "cleared by the Reread's whole read (whole reads sent since it, when cleared; None: not cleared in 12 s)");
        after_the_clear(&seen);
    }

    /// The runner's order, held (leg 10, G4-S1 on the runner): the edit's files snapshot's task held
    /// 3 s, so it answers after the whole read it is chained on, as it did on the runner in runs 11
    /// and 13. The whole read applies first and clears the problem, the record then holding no line
    /// of the edit (the runner's red); the edit is applied after it, its line written and it served.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_chained_snapshot_answering_after_its_whole_read_is_applied_after_it() {
        let seen = run("g4s1b", Some(3000)).await;
        assert_eq!(seen.cleared, Some(1), "cleared by the Reread's whole read (None: not cleared in 12 s)");
        assert!(!seen.at_clear.contains("Admiral Fluffington Again"), "the hold took: the edit not yet applied when the problem cleared: {}", seen.at_clear);
        after_the_clear(&seen);
    }
}

// ---- G4-S2: an edit behind a whole read that fails is read again ---------------------------------

#[cfg(windows)]
mod g4_s2 {
    use super::*;
    use crate::tests_gate1::{text, Door};
    use crate::tests_gate3::g3_s::{read_last, unreadable, Denied};

    async fn served(a: &mut Door, name: &str, id: &str) -> bool {
        let list = a.call("search_elements", json!({"query": name}), 20_000);
        let v = a.wait(list).await;
        text(&v).contains(id)
    }

    async fn file_reads(c: &mut Control) -> u64 {
        c.call("ow/status", json!({})).await["test"]["file_reads"].as_u64().unwrap()
    }

    /// The gate's `gate4b` shape: the last file of `elements/zone` denied, Reread (each file held open a moment, so the
    /// whole read lasts), a character file edited 50 ms later, so its files snapshot waits on the
    /// whole read that fails. As the owner answered ASK.md (2026-12-05 17:00): the edit is served,
    /// with its `changed` line, within a few seconds of that failure (before world_unreadable, which
    /// needs three failed whole reads, and with at most the next try sent), while the folder is still
    /// denied and with no Reread. Over the denied stretch the edit's path is read again once per
    /// failed whole read at most, never once per tick. world_unreadable is still raised by three
    /// failed whole reads, and cleared once the folder is given back by a whole read that succeeds.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn an_edit_behind_a_failing_whole_read_is_read_again() {
        let rig = Rig::with("g4s2", Some(Ask::Always), |sw, _| sw.hold_open_ms = Some(3));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut a = Door::open(&rig.stand, Some("g4s2")).await;
        let mut denied = Denied::new(&read_last(&world));
        let (whole0, files0) = (whole_reads(&mut c).await, file_reads(&mut c).await);
        c.call("ow/reread", json!({"world": wid})).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        edit(&world.join("elements").join("character").join("admiral-fluffington--61946b54.json"), "Admiral Fluffington", "Admiral Fluffington Again");
        const LINE: &str = "\"what\":\"changed\",\"element\":{\"type\":\"character\",\"id\":\"01a19e63-0a34-7473-920d-fb1661946b54\",\"name\":\"Admiral Fluffington Again\"";
        // 1. served, with its line, while the folder is denied
        let mut got = None;
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let rec = record_text(&mut c, &wid).await;
            if rec.contains(LINE) && served(&mut a, "Admiral Fluffington Again", "61946b54").await {
                got = Some((whole_reads(&mut c).await - whole0, unreadable(&mut c, &wid).await.is_some()));
                break;
            }
        }
        let (wholes, raised) = got.expect("the edit served with its changed line while the folder is denied (20 s)");
        assert!(!raised && wholes <= 2, "served soon after the failure: whole reads sent {wholes}, world_unreadable raised {raised}");
        // 2. still denied: three failed whole reads raise world_unreadable
        let mut raised = false;
        for _ in 0..450 {
            tokio::time::sleep(Duration::from_millis(200)).await;
            if unreadable(&mut c, &wid).await.is_some() {
                raised = true;
                break;
            }
        }
        assert!(raised, "world_unreadable after three failed whole reads");
        let (wholes, files) = (whole_reads(&mut c).await - whole0, file_reads(&mut c).await - files0);
        // only the edited file is read alone here: its first snapshot (failed with its base) and the
        // reads again, at most one per failed whole read
        assert!(files >= 2, "the edit's first files snapshot waited on the failing whole read ({files} file reads)");
        assert!(files <= 1 + wholes, "read again once per failed whole read at most, never per tick: {files} file reads, {wholes} whole reads");
        // 3. given back: a whole read that succeeds clears it
        denied.give_back();
        let mut cleared = false;
        for _ in 0..300 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_none() {
                cleared = true;
                break;
            }
        }
        assert!(cleared, "a whole read that succeeds clears world_unreadable (30 s)");
        a.close();
        c.close();
    }
}

// ---- NARROWED G3-M1 half 2: a restart command for a child the worker already reads in ----------

#[cfg(windows)]
mod g3_m1_half2 {
    use super::*;

    /// The most reads open at once in the reads log from `from` on, counting a file open twice as
    /// two (two whole reads side by side open the same files in step).
    fn most_open(log: &Path, from: usize) -> usize {
        let all = std::fs::read_to_string(log).unwrap_or_default();
        let (mut open, mut most) = (0usize, 0usize);
        for l in all[from.min(all.len())..].lines() {
            if l.starts_with("open ") {
                open += 1;
                most = most.max(open);
            } else if l.starts_with("closed ") {
                open = open.saturating_sub(1);
            }
        }
        most
    }

    fn junction(link: &Path, target: &Path) {
        let s = std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J", &link.display().to_string(), &target.display().to_string()]).output().unwrap();
        assert!(s.status.success(), "mklink /J: {}", String::from_utf8_lossy(&s.stdout));
    }

    async fn state(c: &mut Control) -> String {
        c.call("ow/worlds", json!({})).await["worlds"][0]["state"].as_str().unwrap_or("").to_string()
    }

    /// Road (a) of the gate: the world is held through a junction; the junction is pointed at a copy of
    /// the folder, so the world goes `missing` and, at the next look, returns at another final path.
    /// That return grants the new path, which starts the Node child again: the worker starts its read
    /// in the new child at once, and the restart command it queued to itself comes after. That command
    /// must start no second whole read beside the first (each file held open a moment and logged: two
    /// reads side by side show two files open at once).
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_restart_command_after_a_read_in_the_new_child_starts_none_beside_it() {
        let rig = Rig::with("g3m1n", Some(Ask::Always), |sw, _| sw.hold_open_ms = Some(2));
        let a = rig.world("world-a");
        let b = rig.world("world-b");
        let link = rig.dir.join("held");
        junction(&link, &a);
        let log = rig.dir.join("data").join(crate::paths::READS_LOG);
        let mut c = rig.control().await;
        c.hold(&link).await;
        let from = std::fs::read_to_string(&log).map(|s| s.len()).unwrap_or(0);
        std::fs::remove_dir(&link).unwrap();
        junction(&link, &b);
        // missing at the next look (5 s), back at the one after
        let mut seen_missing = false;
        let mut back = false;
        for _ in 0..300 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let s = state(&mut c).await;
            seen_missing |= s == "missing";
            if seen_missing && s == "ready" {
                back = true;
                break;
            }
        }
        assert!(seen_missing && back, "missing, then ready again at the other path");
        // until nothing has been read for 2 s
        let mut last = (0, Duration::ZERO);
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let len = std::fs::read_to_string(&log).map(|s| s.len()).unwrap_or(0);
            if len == last.0 {
                last.1 += Duration::from_millis(100);
                if last.1 >= Duration::from_secs(2) {
                    break;
                }
            } else {
                last = (len, Duration::ZERO);
            }
        }
        assert_eq!(most_open(&log, from), 1, "files open at once after the return (two whole reads side by side open two)");
        c.close();
        let _ = std::fs::remove_dir(&link);
    }
}
