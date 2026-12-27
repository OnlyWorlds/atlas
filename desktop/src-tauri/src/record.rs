//! A battle's record, out of Tangle's tab into the open folder (`tool_record`). The shell writes nothing: it weighs the
//! record, holds the pace, hands the text on to Atlas's page once (`__owShell.__record`, bridge/adapter.js) and asks for
//! the answer by its number. What may be in a record is Atlas's to say (`src/core/record-door.ts`); of it the shell reads
//! the ids alone, to know the same record when it is asked for again. The page is told that it is written only once
//! the folder's own listing holds all of it.

use crate::folder_world::{list, read, settled, strings_of, Place, Read, World};
use crate::panel::{Panel, ATLAS};
use crate::tools::{self, InAtlas};
use serde::Deserialize;
use serde_json::json;
use serde_json::value::RawValue;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::watch;

/// A record's text, whole.
const MOST: usize = 256 << 10;
/// A new record comes this long after the last new one, and no more than so many in one run of the app.
const APART: Duration = Duration::from_secs(10);
const IN_ONE_RUN: usize = 30;
/// How long an asking waits. Counted here: a hidden page's timers are slowed.
const ANSWER: Duration = Duration::from_secs(30);

/// What Atlas's page may answer; anything else is `failed`. `busy` (a pin or a zone in the person's hand) ends the
/// asking too, and is told as `waiting`: nothing is wrong, and the same press again goes on with it.
const OF_ATLAS: [&str; 8] = ["written", "view_only", "other", "none", "gone", "removed", "refused", "failed"];
/// The folders of its elements, in the order they are written.
const FOLDERS: [&str; 3] = ["object", "event", "narrative"];
/// The id of each; none for the Object of a day with no turning point.
type Ids = [Option<String>; 3];
type State = &'static str;

/// A record as the shell reads it: three elements and nothing beside them, each kept as its text. The Object may be
/// null, and is never only missing.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Three<'a> {
    #[serde(borrow)]
    object: &'a RawValue,
    #[serde(borrow)]
    event: &'a RawValue,
    #[serde(borrow)]
    narrative: &'a RawValue,
}

/// The ids of its elements; none when it is too large or no record.
fn ids_of(record: &str) -> Option<Ids> {
    if record.len() > MOST {
        return None;
    }
    let three: Three = serde_json::from_str(record).ok()?;
    let id = |of: &RawValue| {
        let [id] = strings_of(of.get().as_bytes(), ["id"])?;
        id
    };
    let object = if three.object.get() == "null" { None } else { Some(id(three.object)?) };
    Some([object, Some(id(three.event)?), Some(id(three.narrative)?)])
}

/// The record that is on its way.
struct Running {
    world: String,
    ids: Ids,
    /// When it was counted by this asking: the last new one's time before it.
    counted: Option<Option<Instant>>,
    said: watch::Receiver<Option<State>>,
}

#[derive(Default)]
struct Core {
    /// Every record handed on in this run, once each.
    known: Vec<Ids>,
    last: Option<Instant>,
    running: Option<Running>,
    /// The number of the last one handed on.
    sent: u64,
}

enum Begun {
    /// The same one is on its way already.
    Joins(watch::Receiver<Option<State>>),
    /// It is to be handed on under this number.
    New(u64, watch::Sender<Option<State>>, watch::Receiver<Option<State>>),
    Not(State),
}

impl Core {
    fn joins(&self, world: &str, ids: &Ids) -> Option<watch::Receiver<Option<State>>> {
        self.running.as_ref().filter(|r| r.world == world && r.ids == *ids).map(|r| r.said.clone())
    }
    /// One at a time: another waits, as long as the one before it takes, and is not counted yet. The same ids asked
    /// again are never counted.
    fn begin(&mut self, world: &str, ids: &Ids, now: Instant) -> Begun {
        if let Some(said) = self.joins(world, ids) {
            return Begun::Joins(said);
        }
        if self.running.is_some() {
            return Begun::Not("waiting");
        }
        let mut counted = None;
        if !self.known.contains(ids) {
            if self.known.len() >= IN_ONE_RUN {
                return Begun::Not("refused");
            }
            if self.last.is_some_and(|at| now.duration_since(at) < APART) {
                return Begun::Not("too_soon");
            }
            self.known.push(ids.clone());
            counted = Some(self.last.replace(now));
        }
        self.sent += 1;
        let (tell, said) = watch::channel(None);
        self.running = Some(Running { world: world.into(), ids: ids.clone(), counted, said: said.clone() });
        Begun::New(self.sent, tell, said)
    }
    /// The one on its way has its answer. One kept from an earlier run that somebody has taken a part of away was no
    /// new record: it is not counted, so the new one that follows it at the next press need not wait.
    fn ended(&mut self, state: State) {
        let Some(r) = self.running.take() else { return };
        if let Some(before) = r.counted.filter(|_| state == "removed") {
            self.known.retain(|k| *k != r.ids);
            self.last = before;
        }
    }
}

/// Never locked while anything is waited for.
#[derive(Default)]
pub struct Records(Mutex<Core>);

fn core(app: &AppHandle) -> MutexGuard<'_, Core> {
    app.state::<Records>().inner().0.lock().unwrap()
}

/// A record asked for from Tangle's page: what became of it, or `waiting` when nobody knows yet. It then goes on, and
/// the same one asked again joins it; another one asked meanwhile is `waiting` at once.
pub async fn asked(app: &AppHandle, world: String, record: String) -> State {
    let Some(ids) = ids_of(&record) else { return "refused" };
    let joined = core(app).joins(&world, &ids);
    let mut said = match joined {
        Some(said) => said,
        None => {
            let open = match open_as(app, &world) {
                Ok(open) => open,
                Err(state) => return state,
            };
            let begun = core(app).begin(&world, &ids, Instant::now());
            match begun {
                Begun::Not(state) => return state,
                Begun::Joins(said) => said,
                Begun::New(n, tell, said) => {
                    tauri::async_runtime::spawn(follow(app.clone(), n, open, ids, record, tell));
                    said
                }
            }
        }
    };
    let state = match tokio::time::timeout(ANSWER, said.wait_for(Option::is_some)).await {
        Ok(Ok(state)) => (*state).unwrap_or("failed"),
        Ok(Err(_)) => "failed",
        Err(_) => "waiting",
    };
    state
}

/// The open world, when it is the one the page was given; Atlas's door asks the same again of the world it has open.
fn open_as(app: &AppHandle, world: &str) -> Result<InAtlas, State> {
    let open = app.state::<Arc<Panel>>().folder_world();
    let Some((entry, ..)) = &open else { return Err("none") };
    if tools::value_of(app, entry) == world { Ok(open) } else { Err("other") }
}

/// A record handed on, and followed to its end, however long that takes.
async fn follow(app: AppHandle, n: u64, open: InAtlas, ids: Ids, record: String, tell: watch::Sender<Option<State>>) {
    let entry = open.as_ref().map(|o| o.0.clone()).unwrap_or_default();
    let mut state = of_atlas(&app, n, &entry, record).await;
    if state == "written" {
        state = in_the_folder(&app, open, ids).await;
    }
    // first, so that whoever hears it may ask for the next
    core(&app).ended(state);
    let _ = tell.send(Some(state));
}

/// What Atlas's page makes of it. Sent once; a page that does not answer for a while (a question of the browser's, a
/// long task) is asked again, and one that was loaded anew does not know the number.
async fn of_atlas(app: &AppHandle, n: u64, entry: &str, record: String) -> State {
    let js = format!("window.__owShell && window.__owShell.__record && window.__owShell.__record({n}, {}, {})", json!(entry), json!(record));
    drop(record);
    let sent = app.get_webview(ATLAS).is_some_and(|v| v.eval(js).is_ok());
    if !sent {
        return "failed";
    }
    let from = Instant::now();
    loop {
        let js = format!("window.__owShell && window.__owShell.__recorded ? window.__owShell.__recorded({n}) : 'unknown'");
        if let Some(state) = tools::ask(app, ATLAS, js).await.and_then(|said| state_of(&said)) {
            return state;
        }
        tokio::time::sleep(Duration::from_millis(if from.elapsed() < Duration::from_secs(2) { 16 } else { 200 })).await;
    }
}
/// The answer as the page's JSON says it; none while it waits, or when it is no word of the page's at all.
fn state_of(said: &str) -> Option<State> {
    let said = said.strip_prefix('"')?.strip_suffix('"')?;
    match said {
        "waiting" => None,
        "busy" => Some("waiting"),
        _ => Some(OF_ATLAS.iter().copied().find(|s| *s == said).unwrap_or("failed")),
    }
}

/// Atlas says that it is written: whether the disk says so too. Asked of the folder it was for, whatever is open by now.
async fn in_the_folder(app: &AppHandle, open: InAtlas, ids: Ids) -> State {
    let share = open.as_ref().and_then(|(_, _, vault)| vault.as_deref()).and_then(|v| app.state::<crate::fsops::Fs>().share_of(v));
    let at = app.clone();
    let looked = crate::fsops::apart_in(share, move || {
        Ok(match tools::place(&at, open) {
            Place::At(w) if all_there(&w, &ids) => "written",
            Place::At(_) => "failed",
            _ => "gone",
        })
    });
    looked.await.unwrap_or("failed")
}

/// Whether the folder's own listing holds these, each in its type's folder.
fn all_there(w: &World, ids: &Ids) -> bool {
    let Some(listing) = list(w) else { return false };
    FOLDERS.iter().zip(ids).filter_map(|(of, id)| Some((of, id.as_ref()?))).all(|(of, id)| {
        let under = format!("elements/{of}/");
        // a file is named by the end of its id: that one is looked into first
        let end = id.get(id.len().saturating_sub(8)..).unwrap_or(id);
        let (named, others): (Vec<_>, Vec<_>) = listing.files.iter().filter(|f| f.path.starts_with(&under)).partition(|f| f.path.contains(end));
        let holds = |r: Read| match r {
            Read::Bytes(b) => strings_of(&b, ["id"]).is_some_and(|[own]| own.as_deref() == Some(id.as_str())),
            _ => false,
        };
        named.iter().any(|f| holds(settled(&f.disk))) || others.iter().any(|f| holds(read(&f.disk)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder_world::tests::Folder;

    fn ids(n: usize) -> Ids {
        ["o", "e", "n"].map(|k| Some(format!("{k}{n}")))
    }
    fn record(ids: &Ids) -> String {
        json!({ "object": { "id": ids[0], "name": "a" }, "event": { "id": ids[1] }, "narrative": { "id": ids[2] } }).to_string()
    }

    #[test]
    fn a_record_is_three_elements_of_at_most_256_kb() {
        assert_eq!(ids_of(&record(&ids(1))), Some(ids(1)));
        // a day with no turning point: its Object is null, and never only missing
        assert_eq!(ids_of(r#"{"object": null, "event":{"id":"b"},"narrative":{"id":"c"}}"#), Some([None, Some("b".into()), Some("c".into())]));
        for no in [
            "", "null", "[]", "{}", r#"{"object":{"id":"a"},"event":{"id":"b"}}"#, r#"{"event":{"id":"b"},"narrative":{"id":"c"}}"#, r#"{"object":null,"event":null,"narrative":{"id":"c"}}"#, r#"{"object":{"id":"a"},"event":{"id":"b"},"narrative":{"id":"c"},"story":{"id":"d"}}"#,
            r#"{"object":{"id":"a"},"event":{"id":"b"},"narrative":{"id":3}}"#, r#"{"object":{"id":"a"},"event":{"id":"b"},"narrative":{}}"#, r#"{"object":[],"event":{"id":"b"},"narrative":{"id":"c"}}"#,
            r#"{"object":{"id":"a"},"object":{"id":"z"},"event":{"id":"b"},"narrative":{"id":"c"}}"#,
        ] {
            assert_eq!(ids_of(no), None, "{no}");
        }
        // to the byte
        let of = |long: usize| {
            let bare = record(&ids(1));
            bare.replace("\"a\"", &format!("\"{}\"", "x".repeat(long + 1 - bare.len())))
        };
        assert_eq!((of(MOST).len(), ids_of(&of(MOST)).is_some()), (MOST, true));
        assert_eq!((of(MOST + 1).len(), ids_of(&of(MOST + 1)).is_some()), (MOST + 1, false));
        // nested without end, it is read to its bound and no further
        assert_eq!(ids_of(&format!(r#"{{"object":{{"id":"a","x":{}{}}},"event":{{"id":"b"}},"narrative":{{"id":"c"}}}}"#, "[".repeat(100_000), "]".repeat(100_000))), None);
    }

    /// What `begin` says, the one on its way ended with `state` when it was handed on.
    fn once(c: &mut Core, ids: &Ids, now: Instant, state: State) -> State {
        match c.begin("w", ids, now) {
            Begun::New(..) => {
                c.ended(state);
                "new"
            }
            Begun::Joins(_) => "joins",
            Begun::Not(state) => state,
        }
    }

    #[test]
    fn a_new_record_every_ten_seconds_and_the_same_one_whenever() {
        let mut c = Core::default();
        let from = Instant::now();
        let at = |s: f32| from + Duration::from_secs_f32(s);
        assert_eq!(once(&mut c, &ids(1), at(0.0), "failed"), "new");
        assert_eq!(once(&mut c, &ids(2), at(1.0), "written"), "too_soon");
        // the same again at once, and as often as it takes
        for _ in 0..50 {
            assert_eq!(once(&mut c, &ids(1), at(1.0), "failed"), "new");
        }
        assert_eq!(once(&mut c, &ids(2), at(9.9), "written"), "too_soon");
        assert_eq!(once(&mut c, &ids(2), at(10.0), "written"), "new");
        assert_eq!(once(&mut c, &ids(3), at(19.9), "written"), "too_soon");
    }

    #[test]
    fn thirty_in_one_run_and_the_thirty_first_is_refused() {
        let mut c = Core::default();
        let from = Instant::now();
        let at = |n: usize| from + APART * n as u32;
        for n in 0..IN_ONE_RUN {
            assert_eq!(once(&mut c, &ids(n), at(n), "written"), "new", "{n}");
        }
        assert_eq!(once(&mut c, &ids(99), at(99), "written"), "refused");
        assert_eq!(once(&mut c, &ids(7), at(99), "written"), "new", "one of the thirty is still answered");
    }

    #[test]
    fn one_at_a_time_and_the_same_one_joins_it() {
        let mut c = Core::default();
        let from = Instant::now();
        let Begun::New(1, tell, _said) = c.begin("w", &ids(1), from) else { panic!("the first is handed on") };
        let Begun::Joins(said) = c.begin("w", &ids(1), from) else { panic!("the same joins") };
        assert!(c.joins("w", &ids(1)).is_some() && c.joins("w", &ids(2)).is_none() && c.joins("v", &ids(1)).is_none());
        // another one, long after, and the same for another world: not beside it
        assert!(matches!(c.begin("w", &ids(2), from + APART * 9), Begun::Not("waiting")));
        assert!(matches!(c.begin("v", &ids(1), from), Begun::Not("waiting")));
        // within the ten seconds too: that it waits is the truer word
        assert!(matches!(c.begin("w", &ids(2), from), Begun::Not("waiting")));
        assert_eq!(c.known, [ids(1)], "and it is not counted");
        c.ended("written");
        tell.send(Some("written")).unwrap();
        assert_eq!(*said.borrow(), Some("written"));
        assert!(matches!(c.begin("w", &ids(2), from + APART), Begun::New(2, ..)));
    }

    #[test]
    fn one_that_was_taken_apart_in_an_earlier_run_is_no_new_record() {
        let mut c = Core::default();
        let from = Instant::now();
        assert_eq!(once(&mut c, &ids(1), from, "removed"), "new");
        assert_eq!(once(&mut c, &ids(2), from, "written"), "new", "the one after it need not wait");
        assert_eq!(c.known, [ids(2)]);
        // one that was counted before stays counted, and the pace stays what it was
        assert_eq!(once(&mut c, &ids(2), from, "removed"), "new");
        assert_eq!(once(&mut c, &ids(3), from, "written"), "too_soon");
        assert_eq!(c.known, [ids(2)]);
    }

    #[test]
    fn atlas_says_one_of_its_states_or_it_failed() {
        for not_yet in ["\"waiting\"", "null", "", "{}", "\""] {
            assert_eq!(state_of(not_yet), None, "{not_yet}");
        }
        for s in OF_ATLAS {
            assert_eq!(state_of(&format!("\"{s}\"")), Some(s));
        }
        // a pin in somebody's hand: the asking is over, and the person is told to press again
        assert_eq!(state_of("\"busy\""), Some("waiting"));
        for other in ["\"unknown\"", "\"too_soon\"", "\"Written\"", "\"\""] {
            assert_eq!(state_of(other), Some("failed"), "{other}");
        }
    }

    #[test]
    fn written_is_what_the_folders_own_listing_says() {
        let d = Folder::new("record");
        let three = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000c"].map(String::from);
        let ids = three.clone().map(Some);
        let no_object = [None, ids[1].clone(), ids[2].clone()];
        let holds = |d: &Folder, ids: &Ids| match d.place() {
            Place::At(w) => all_there(&w, ids),
            _ => false,
        };
        let there = |d: &Folder| holds(d, &ids);
        let el = |id: &str| json!({ "id": id, "name": "x" }).to_string();
        assert!(!there(&d), "no world");
        d.put("world.json", "{}");
        d.put("elements/object/trope--0000000a.json", el(&three[0])).put("elements/event/salt--0000000b.json", el(&three[1]));
        assert!(!there(&d), "two of them");
        // a file with the name and another id, one in another type's folder, and one that is empty
        d.put("elements/narrative/c--0000000c.json", el("other")).put("elements/event/c--0000000c.json", el(&three[2]));
        assert!(!there(&d));
        d.put("elements/narrative/c--0000000c.json", "");
        assert!(!there(&d));
        // under a name of somebody else's making it is there all the same
        d.put("elements/narrative/my-chronicle.json", el(&three[2]));
        assert!(there(&d) && holds(&d, &no_object));
        // with no Object in the record none is looked for, and with one it is
        std::fs::remove_file(d.at("elements/object/trope--0000000a.json")).unwrap();
        assert!(!there(&d) && holds(&d, &no_object));
    }
}
