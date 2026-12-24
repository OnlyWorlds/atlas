//! One held world's task (spec §2d, §2f, §2g): its watch, its settles, its snapshots, its problems
//! and its change lines. Which files count, and what each file is, is the reader's: this task asks
//! the glue (`counts`, the read report) and never opens a file of the world.

use super::node::NodeErr;
use super::{Svc, WKey, WState};
use crate::kept::{AllowList, HeldEntry, HeldList};
use crate::paths;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

#[cfg(windows)]
use crate::win::watch::{Watch, WatchEvent};

pub enum Cmd {
    /// The Node child was started again: read whole, from `reading`, with no change lines.
    NodeRestarted,
    /// `reread`: the folder read whole again.
    Reread,
    Stop,
}

pub type HoldAnswer = Result<Value, (&'static str, String)>;

const SETTLE: Duration = Duration::from_millis(300);
const RECHECK: Duration = Duration::from_secs(1);
const LOOK: Duration = Duration::from_secs(5);
/// How the glue's files read begins its error when the set it starts from failed (`glue.js`).
const BASE_FAILED: &str = "base failed: ";

#[derive(Clone, Debug)]
struct Served {
    path: String,
    typ: Value,
    id: Value,
    name: Value,
}

/// What a changed path is, by its notices.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pending {
    File,
    Folder,
    /// A link or another reparse point (gate 1, D-M1): the world is read whole, which follows no link.
    Link,
}

struct Used {
    set: u64,
    client: u64,
    served: Vec<Served>,
}

#[derive(Clone, Debug, PartialEq)]
enum Lines {
    None,
    Whole,
    Files { read: Vec<String> },
}

enum Kind {
    Whole,
    Files(Vec<String>),
}

struct Made {
    seq: u64,
    gen: u64,
    lines: Lines,
    set: u64,
    client: u64,
    report: Value,
    id: Option<String>,
    name: Option<String>,
    paths: Vec<String>,
    /// For a files read: what became of each path ("read", "gone", "failed").
    results: HashMap<String, String>,
    /// A second snapshot with old entries put back: what the first one decided.
    analysis: Option<Analysis>,
    raw_set: u64,
    /// The set it started from (a files read), while it is in flight.
    base: Option<u64>,
    /// Made by a whole read (a second snapshot with old entries put back keeps its first's).
    whole: bool,
}

#[derive(Clone, Default)]
struct Analysis {
    reverted: Vec<String>,
    new_problems: Vec<(String, String, Value)>,
    cleared: Vec<String>,
}

/// What a snapshot's making gave: the snapshot, or why it failed (its seq, its set, the set it
/// started from).
type Made1 = Result<Made, (u64, NodeErr)>;
struct Failed {
    seq: u64,
    set: u64,
    base: Option<u64>,
    err: NodeErr,
    /// A files read's paths (none for a whole read or a `derive`).
    paths: Vec<String>,
}
type Done = Result<Made, Failed>;

pub fn spawn(svc: Svc, key: WKey, probe: Option<oneshot::Sender<HoldAnswer>>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let (folder, final_path) = {
        let mut c = svc.lock();
        let Some(w) = c.world_mut(key) else { return };
        if let Some(old) = w.worker.replace(tx) {
            let _ = old.send(Cmd::Stop);
        }
        (w.folder.clone(), w.final_path.clone())
    };
    let (done_tx, done_rx) = mpsc::unbounded_channel();
    let worker = Worker {
        svc,
        key,
        folder,
        final_path,
        gen: 0,
        #[cfg(windows)]
        watch: None,
        pending: HashMap::new(),
        rechecks: vec![],
        entries: HashSet::new(),
        latest_set: None,
        used: None,
        seq: 0,
        applied: 0,
        strikes: HashMap::new(),
        probe,
        missing: false,
        was_unreadable: false,
        done_tx,
        live_sets: BTreeSet::new(),
        inflight_bases: HashMap::new(),
        retry_whole: None,
        failures: 0,
        files_started: 0,
        whole: None,
        whole_again: false,
        inflight: BTreeSet::new(),
        held: BTreeMap::new(),
    };
    tokio::spawn(worker.run(rx, done_rx));
}

struct Worker {
    svc: Svc,
    key: WKey,
    folder: String,
    final_path: PathBuf,
    gen: u64,
    #[cfg(windows)]
    watch: Option<Watch>,
    /// Paths changed and not yet settled: when last changed, and what it is.
    pending: HashMap<String, (Instant, Pending)>,
    rechecks: Vec<(Instant, String)>,
    entries: HashSet<String>,
    latest_set: Option<u64>,
    used: Option<Used>,
    seq: u64,
    applied: u64,
    strikes: HashMap<String, u8>,
    probe: Option<oneshot::Sender<HoldAnswer>>,
    /// A whole read to try again, after a snapshot failed (gate 1, P-M2).
    retry_whole: Option<Instant>,
    /// Failed whole reads in a row (and files snapshots that failed on their own, not with the set
    /// they started from): the next try waits 1 s, then 2, 4, ... at most 60 (gate 3, G3-S1).
    failures: u32,
    missing: bool,
    was_unreadable: bool,
    done_tx: mpsc::UnboundedSender<Done>,
    live_sets: BTreeSet<u64>,
    inflight_bases: HashMap<u64, u64>,
    /// Files snapshots started, for the test switch that delays every other one's task (gate 3).
    files_started: u64,
    /// The whole read in flight (its set, and the Node child it reads in): at most one at a time
    /// (gate 3, G3-M1; the child, gate 4's NARROWED G3-M1 half 2).
    whole: Option<(u64, u64)>,
    /// A whole read was asked for while one ran: it runs once when that one ends.
    whole_again: bool,
    /// Snapshots started (their seq) whose answer has not been handled yet (gate 4, G4-S1).
    inflight: BTreeSet<u64>,
    /// Answers that came before an earlier snapshot's: each waits for every earlier one (§2g:
    /// "Snapshots take effect in the order they were started").
    held: BTreeMap<u64, Done>,
}

impl Worker {
    async fn run(mut self, mut cmds: mpsc::UnboundedReceiver<Cmd>, mut done: mpsc::UnboundedReceiver<Done>) {
        #[cfg(windows)]
        let (wtx, mut wrx) = mpsc::unbounded_channel::<WatchEvent>();
        #[cfg(not(windows))]
        let (_wtx, mut wrx) = mpsc::unbounded_channel::<()>();
        // the watch starts before the first read (§2g)
        #[cfg(windows)]
        {
            if !self.start_watch(&wtx) {
                if self.probe.is_some() {
                    self.refuse("not_a_world", "The folder could not be watched.");
                    return;
                }
                self.go_missing();
            }
        }
        if !self.missing {
            self.gen = self.svc.lock().node_gen;
            self.start(Kind::Whole, Lines::None);
        }
        let mut tick = tokio::time::interval(Duration::from_millis(50));
        let mut look = tokio::time::interval(LOOK);
        look.tick().await;
        loop {
            tokio::select! {
                cmd = cmds.recv() => match cmd {
                    None | Some(Cmd::Stop) => break,
                    Some(Cmd::NodeRestarted) if matches!(self.whole, Some((_, g)) if g == self.svc.lock().node_gen) => {
                        // a whole read already runs in the child that started (the folder's return
                        // started it there, or an earlier restart command did): this command is a
                        // later ask, remembered once, never a read beside it (gate 4, NARROWED G3-M1
                        // half 2)
                        if !self.whole_again {
                            crate::logln!("world {} restart told after its read in the new child began: it follows that read", self.key);
                        }
                        self.whole_again = true;
                    }
                    Some(Cmd::NodeRestarted) => {
                        // the old child's reads ended with it
                        self.whole = None;
                        self.whole_again = false;
                        self.retry_whole = None;
                        self.used = None;
                        self.latest_set = None;
                        self.entries.clear();
                        self.live_sets.clear();
                        self.inflight_bases.clear();
                        self.inflight.clear();
                        self.applied = self.seq;
                        self.gen = self.svc.lock().node_gen;
                        if !self.missing { self.start(Kind::Whole, Lines::None); }
                    }
                    Some(Cmd::Reread) => {
                        if !self.missing {
                            let l = if self.used.is_some() { Lines::Whole } else { Lines::None };
                            self.start(Kind::Whole, l);
                        }
                    }
                },
                Some(d) = done.recv() => {
                    if self.arrived(d) { break; }
                }
                ev = wrx.recv() => {
                    #[cfg(windows)]
                    if let Some(ev) = ev { self.on_watch(ev); }
                    #[cfg(not(windows))]
                    let _ = ev;
                }
                _ = tick.tick() => { self.settle().await; }
                _ = look.tick() => {
                    #[cfg(windows)]
                    self.look(&wtx);
                }
            }
            // answers held for an earlier snapshot that will not come now (a restart, `missing`)
            if self.drain() {
                break;
            }
            if self.probe.is_none() && self.svc.lock().world(self.key).is_none() {
                break;
            }
        }
        self.free_all();
        #[cfg(windows)]
        if self.watch.take().is_some() {
            self.svc.lock().watches -= 1;
        }
    }

    // ---- the watch -----------------------------------------------------------------------

    #[cfg(windows)]
    fn start_watch(&mut self, wtx: &mpsc::UnboundedSender<WatchEvent>) -> bool {
        match Watch::start(&self.final_path, wtx.clone()) {
            Ok(w) => {
                self.watch = Some(w);
                self.svc.lock().watches += 1;
                true
            }
            Err(_) => false,
        }
    }

    #[cfg(windows)]
    fn on_watch(&mut self, ev: WatchEvent) {
        if self.missing {
            return;
        }
        match ev {
            WatchEvent::Overflow => {
                let l = if self.used.is_some() { Lines::Whole } else { Lines::None };
                self.start(Kind::Whole, l);
            }
            WatchEvent::Ended => {
                let (wtx, _) = mpsc::unbounded_channel();
                self.look(&wtx);
            }
            WatchEvent::Change { rel, is_dir, action, reparse } => {
                // a folder's own name made, removed or renamed counts; a folder merely "modified"
                // (its times, as files inside it change) does not: those files report themselves
                if rel.is_empty() || (is_dir && !reparse && action == crate::win::watch::Action::Modified) {
                    return;
                }
                // a link stays a link until it settles, whatever notice follows it
                let was_link = self.pending.get(&rel).map(|(_, k)| *k == Pending::Link).unwrap_or(false);
                let kind = if reparse || was_link {
                    Pending::Link
                } else if is_dir {
                    Pending::Folder
                } else {
                    Pending::File
                };
                self.pending.insert(rel, (Instant::now(), kind));
            }
        }
    }

    /// Every 5 s: does the held path still name the folder the watch holds (§2d)?
    #[cfg(windows)]
    fn look(&mut self, wtx: &mpsc::UnboundedSender<WatchEvent>) {
        if self.probe.is_some() {
            return;
        }
        let given = PathBuf::from(&self.folder);
        if self.missing {
            if !given.is_dir() {
                return;
            }
            let final_path = std::fs::canonicalize(&given).map(|p| paths::plain(&p)).unwrap_or(given.clone());
            self.final_path = final_path.clone();
            {
                let mut c = self.svc.lock();
                if let Some(w) = c.world_mut(self.key) {
                    w.final_path = final_path;
                    w.state = WState::Reading;
                }
                c.emit_world(self.key);
            }
            if !self.start_watch(wtx) {
                self.go_missing();
                return;
            }
            self.missing = false;
            {
                let mut c = self.svc.lock();
                self.svc.ensure_grant(&mut c);
                self.gen = c.node_gen;
            }
            self.used = None;
            self.start(Kind::Whole, Lines::None);
            return;
        }
        let same = match (&self.watch, crate::win::sec::file_id(&given)) {
            (Some(w), Ok(id)) => w.id == id,
            _ => false,
        };
        if !same {
            self.go_missing();
        }
    }

    fn go_missing(&mut self) {
        #[cfg(windows)]
        if self.watch.take().is_some() {
            self.svc.lock().watches -= 1;
        }
        self.missing = true;
        self.retry_whole = None;
        // the folder's return reads whole (after a whole read still in flight, if one is)
        self.whole_again = false;
        self.pending.clear();
        self.rechecks.clear();
        self.used = None;
        self.free_all();
        self.latest_set = None;
        self.entries.clear();
        // what is in flight now is stale when it comes; it holds nothing back (gate 4, G4-S1)
        self.inflight.clear();
        self.applied = self.seq;
        let mut c = self.svc.lock();
        if let Some(w) = c.world_mut(self.key) {
            w.state = WState::Missing;
            w.client = None;
            w.elements = None;
            w.snapshot_at = None;
        }
        self.svc.update_tools(&mut c);
        c.emit_world(self.key);
        drop(c);
        self.svc.poke();
    }

    // ---- settling ------------------------------------------------------------------------

    async fn settle(&mut self) {
        if self.missing {
            return;
        }
        let now = Instant::now();
        if self.retry_whole.map(|t| now >= t).unwrap_or(false) {
            self.retry_whole = None;
            let l = if self.used.is_some() { Lines::Whole } else { Lines::None };
            self.start(Kind::Whole, l);
        }
        let due: Vec<(String, Pending)> = self.pending.iter().filter(|(_, (t, _))| now.duration_since(*t) >= SETTLE).map(|(p, (_, d))| (p.clone(), *d)).collect();
        for (p, _) in &due {
            self.pending.remove(p);
        }
        let mut files: Vec<String> = vec![];
        for (p, d) in &due {
            if *d == Pending::File {
                files.push(p.clone());
            }
        }
        let rech: Vec<String> = self.rechecks.iter().filter(|(t, _)| *t <= now).map(|(_, p)| p.clone()).collect();
        self.rechecks.retain(|(t, _)| *t > now);
        for p in rech {
            if !files.contains(&p) && !self.pending.contains_key(&p) {
                files.push(p);
            }
        }
        if due.is_empty() && files.is_empty() {
            return;
        }
        // folders: read whole when the reader says a counted file can sit there; a link, when the
        // reader would count its path as a folder or as a file (gate 1, D-M1): the whole read
        // follows no link, so it serves what the folder holds
        let mut ask: Vec<String> = vec![];
        for (p, d) in &due {
            match d {
                Pending::Folder => ask.push(format!("{p}/")),
                Pending::Link => {
                    ask.push(format!("{p}/"));
                    ask.push(p.clone());
                }
                Pending::File => {}
            }
        }
        let mut alone = vec![];
        let mut new_files = vec![];
        for f in files {
            if self.entries.contains(&f) {
                alone.push(f);
            } else {
                new_files.push(f);
            }
        }
        let n_dirs = ask.len();
        ask.extend(new_files.iter().cloned());
        let mut whole = false;
        if !ask.is_empty() {
            let counts = self.counts(&ask).await;
            for (i, p) in ask.iter().enumerate() {
                // bundle job §2c (over the service's §2f): a name the reader collects as misnamed
                // counts as a change of the world, so a held world turns unreadable at that change
                if counts.get(i).copied().flatten() != Some(true) && !misspelled(p) {
                    continue;
                }
                if i < n_dirs {
                    whole = true;
                } else if self.final_path.join(p.replace('/', "\\")).exists() {
                    // a new path that is gone again when it settles causes nothing
                    whole = true;
                }
            }
        }
        if whole {
            let l = if self.used.is_some() { Lines::Whole } else { Lines::None };
            self.start(Kind::Whole, l);
        } else if !alone.is_empty() {
            alone.sort();
            self.start(Kind::Files(alone.clone()), Lines::Files { read: alone });
        }
    }

    async fn counts(&self, paths: &[String]) -> Vec<Option<bool>> {
        let child = self.svc.lock().node.clone();
        let Some(child) = child else { return vec![None; paths.len()] };
        match child.ask("counts", json!({ "paths": paths })).await {
            Ok(v) => v.get("counts").and_then(Value::as_array).map(|a| a.iter().map(Value::as_bool).collect()).unwrap_or_default(),
            Err(_) => vec![None; paths.len()],
        }
    }

    // ---- making snapshots ----------------------------------------------------------------

    /// Starts a snapshot from the newest entries there are (§2g).
    fn start(&mut self, kind: Kind, lines: Lines) {
        let base = self.latest_set;
        let kind = match (kind, base) {
            (Kind::Files(_), None) => Kind::Whole,
            (k, _) => k,
        };
        let whole = matches!(kind, Kind::Whole);
        if whole && self.whole.is_some() {
            // at most one whole read in flight: a later ask (a retry, a reread, an overflow, a new
            // file or folder) is remembered once and runs when the one in flight ends, from the
            // newest entries then (gate 3, G3-M1)
            if !self.whole_again {
                crate::logln!("world {} whole read asked while one runs: it follows that one", self.key);
            }
            self.whole_again = true;
            return;
        }
        crate::logln!("world {} snapshot {} ({:?})", self.key, match &kind { Kind::Whole => "whole".to_string(), Kind::Files(f) => format!("{} files", f.len()) }, lines);
        let svc = self.svc.clone();
        let set = svc.next_id();
        let client = svc.next_id();
        self.seq += 1;
        let seq = self.seq;
        self.inflight.insert(seq);
        let gen = self.gen;
        if whole {
            self.whole = Some((set, gen));
        }
        let lines = if matches!(kind, Kind::Whole) && matches!(lines, Lines::Files { .. }) { Lines::Whole } else { lines };
        self.latest_set = Some(set);
        self.live_sets.insert(set);
        if let Some(b) = base {
            *self.inflight_bases.entry(b).or_default() += 1;
        }
        let folder = self.final_path.clone();
        let tx = self.done_tx.clone();
        let delay = self.delay_for(&kind);
        let files = match &kind {
            Kind::Files(f) => f.clone(),
            Kind::Whole => vec![],
        };
        // the request is queued here, by the worker, so the child gets the snapshots' requests in
        // the order they started: a files snapshot's base was asked for before it (gate 3, G3-M1)
        let sent = send_read(&svc, gen, kind, base, set, &folder);
        tokio::spawn(async move {
            if let Some(d) = delay {
                tokio::time::sleep(d).await;
            }
            let r = make(&svc, gen, seq, sent, base, set, client, lines, whole).await;
            let _ = tx.send(
                r.map(|mut m| {
                    m.raw_set = set;
                    m
                })
                .map_err(|(seq, err)| Failed { seq, set, base, err, paths: files }),
            );
        });
    }

    /// Test build (gate 3, G3-M1): the first, third, ... files snapshot's task waits a moment; (gate
    /// 4) every whole read's task, with its own switch.
    fn delay_for(&mut self, kind: &Kind) -> Option<Duration> {
        if matches!(kind, Kind::Whole) {
            // test build (gate 4, G3-S2 (a)): every whole read's task waits
            return self.svc.sw.whole_delay_ms.filter(|m| *m > 0).map(Duration::from_millis);
        }
        let ms = self.svc.sw.snapshot_delay_ms.filter(|m| *m > 0)?;
        if !matches!(kind, Kind::Files(_)) {
            return None;
        }
        self.files_started += 1;
        (self.files_started % 2 == 1).then(|| Duration::from_millis(ms))
    }

    /// A snapshot's answer came. It is handled in start order (§2g; gate 4, G4-S1): one that comes
    /// while an earlier snapshot is still in flight is held until that one has been handled
    /// (applied, or failed), so no snapshot is dropped as stale for arriving first. True when the
    /// task should end (a probe refused).
    fn arrived(&mut self, d: Done) -> bool {
        let seq = match &d {
            Ok(m) => m.seq,
            Err(f) => f.seq,
        };
        if !self.inflight.contains(&seq) {
            // started before a restart of the child or a `missing`: stale, handled as it comes
            return self.on_done(d);
        }
        self.held.insert(seq, d);
        self.drain()
    }

    /// Handles the held answers that no earlier snapshot in flight holds back, oldest first.
    fn drain(&mut self) -> bool {
        while let Some(next) = self.held.keys().next().copied() {
            if self.inflight.range(..next).next().is_some() {
                return false;
            }
            let Some(d) = self.held.remove(&next) else { break };
            self.inflight.remove(&next);
            if self.on_done(d) {
                return true;
            }
        }
        false
    }

    /// A snapshot came back, in its turn. True when the task should end (a probe refused).
    fn on_done(&mut self, d: Done) -> bool {
        // the whole read in flight ended (its own answer; a second snapshot with old entries put
        // back reads no file)
        let ended_whole = match &d {
            Ok(m) => m.analysis.is_none() && Some(m.raw_set) == self.whole.map(|w| w.0),
            Err(f) => Some(f.set) == self.whole.map(|w| w.0),
        };
        let failed = d.is_err();
        if ended_whole {
            self.whole = None;
        }
        let stop = self.on_done_inner(d);
        if ended_whole && self.whole_again && !stop {
            self.whole_again = false;
            if failed {
                // the try after the back-off is that read (gate 1, P-M2)
                if self.retry_whole.is_none() {
                    self.retry_whole = Some(Instant::now());
                }
            } else if !self.missing {
                let l = if self.used.is_some() { Lines::Whole } else { Lines::None };
                self.start(Kind::Whole, l);
            }
        }
        stop
    }

    fn on_done_inner(&mut self, d: Done) -> bool {
        let m = match d {
            Ok(m) => m,
            Err(f) => {
                if let Some(b) = f.base {
                    self.unbase(b);
                }
                self.live_sets.remove(&f.set);
                let NodeErr::Failed(e) = f.err else {
                    // the child ended or was replaced: a NodeRestarted command follows
                    return false;
                };
                crate::logln!("world {} read failed: {e}", self.key);
                if self.probe.is_some() {
                    // not that there is no world in it: the window tries it again
                    self.refuse("unreadable", "The folder could not be read.");
                    return true;
                }
                // the set it would have made is not there: the next snapshot starts from the last
                // one applied (none: a whole read), and a whole read is tried again (gate 1, P-M2)
                if self.latest_set == Some(f.set) {
                    self.latest_set = self.used.as_ref().map(|u| u.set);
                }
                let wait = Duration::from_secs(1u64 << self.failures.min(6)).min(Duration::from_secs(60));
                if e.starts_with(BASE_FAILED) {
                    // failed only with the set it started from: that one's failure is counted, and
                    // it sets the next try; this one only makes sure a try comes (gate 3, G3-S1)
                    if self.retry_whole.is_none() {
                        self.retry_whole = Some(Instant::now() + wait);
                    }
                    // its files were never read: they go back with the time of the failure, and are
                    // read at the next settle from the newest entries there are (§2g; gate 4, G4-S2)
                    let now = Instant::now();
                    for p in f.paths {
                        if !self.rechecks.iter().any(|(_, q)| *q == p) {
                            self.rechecks.push((now, p));
                        }
                    }
                    return false;
                }
                self.failures += 1;
                self.retry_whole = Some(Instant::now() + wait);
                // three in a row are said, not only logged; the world keeps serving its last
                // snapshot, and only a whole read that succeeds clears it and the count (`commit`)
                // (gate 2, G2-S3; gate 3, G3-S2)
                if self.failures >= 3 {
                    let mut c = self.svc.lock();
                    c.problem(Some(self.key), None, "world_unreadable", Value::Null);
                }
                return false;
            }
        };
        if let Some(b) = self.base_of(&m) {
            self.unbase(b);
        }
        if m.analysis.is_none() && Some(m.raw_set) == self.latest_set {
            self.entries = m.paths.iter().cloned().collect();
        }
        // stale: made by a child that is gone, or started before a restart or a `missing` (answers
        // started since come in start order, so none of them is ever older than one applied)
        if m.gen != self.svc.lock().node_gen || m.seq <= self.applied {
            self.free(&[m.set], &[m.client]);
            return false;
        }
        let world = m.report.get("world").and_then(Value::as_bool).unwrap_or(false);
        if !world {
            return self.apply_unreadable(m);
        }
        if m.analysis.is_some() {
            return self.apply(m);
        }
        let analysis = self.analyse(&m);
        if let (false, Some(used_set)) = (analysis.reverted.is_empty(), self.used.as_ref().map(|u| u.set)) {
            // the snapshot with the new bytes is made and not used: a second, with the old entries in place
            let svc = self.svc.clone();
            let set = svc.next_id();
            let client = svc.next_id();
            self.live_sets.insert(set);
            let tx = self.done_tx.clone();
            let (seq, gen, lines, raw, whole) = (m.seq, m.gen, m.lines.clone(), m.set, m.whole);
            let paths = analysis.reverted.clone();
            self.free(&[], &[m.client]);
            // this snapshot is still in flight until its second answers: later ones wait for it
            self.inflight.insert(seq);
            tokio::spawn(async move {
                let r = derive(&svc, gen, seq, raw, used_set, &paths, set, client, lines, analysis, whole).await;
                let _ = tx.send(
                    r.map(|mut x| {
                        x.raw_set = raw;
                        x
                    })
                    .map_err(|(seq, err)| Failed { seq, set, base: None, err, paths: vec![] }),
                );
            });
            return false;
        }
        let mut m = m;
        m.analysis = Some(analysis);
        self.apply(m)
    }

    /// A snapshot that started from set `b` is no longer in flight.
    fn unbase(&mut self, b: u64) {
        if let Some(n) = self.inflight_bases.get_mut(&b) {
            *n -= 1;
            if *n == 0 {
                self.inflight_bases.remove(&b);
            }
        }
    }

    fn base_of(&self, m: &Made) -> Option<u64> {
        m.base
    }

    /// Which skipped files keep their old entry, which become problems, which problems clear (§2g).
    fn analyse(&mut self, m: &Made) -> Analysis {
        let mut a = Analysis::default();
        let read_all = matches!(m.lines, Lines::Whole | Lines::None);
        let read: HashSet<String> = match &m.lines {
            Lines::Files { read } => read.iter().cloned().collect(),
            _ => HashSet::new(),
        };
        let was_read = |p: &str| read_all || read.contains(p);
        let served_new: HashMap<String, &Value> = m
            .report
            .get("served")
            .and_then(Value::as_array)
            .map(|v| v.iter().filter_map(|s| Some((s.get("path")?.as_str()?.to_string(), s))).collect())
            .unwrap_or_default();
        let used_paths: HashSet<String> = self.used.as_ref().map(|u| u.served.iter().map(|s| s.path.clone()).collect()).unwrap_or_default();
        let standing: Vec<(String, String)> = {
            let c = self.svc.lock();
            c.problems.iter().filter(|p| p.wkey == Some(self.key)).filter_map(|p| Some((p.path.clone()?, p.reason.clone()))).collect()
        };
        let skipped: Vec<Value> = m.report.get("skipped").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut skipped_paths = HashSet::new();
        for s in &skipped {
            let Some(path) = s.get("path").and_then(Value::as_str) else { continue };
            let reason = s.get("reason").and_then(Value::as_str).unwrap_or("").to_string();
            skipped_paths.insert(path.to_string());
            if standing.iter().any(|(p, r)| p == path && *r == reason) {
                continue;
            }
            // a duplicate is the problem of the path that changed (§2g)
            let mut target = path.to_string();
            if reason == "duplicate" && !was_read(path) {
                if let Some(id) = s.get("id") {
                    if let Some((p, _)) = served_new.iter().find(|(p, sv)| read.contains(*p) && sv.get("id") == Some(id)) {
                        target = p.clone();
                    }
                }
            }
            let strike = self.strikes.get(&target).copied().unwrap_or(0);
            if strike >= 1 && was_read(&target) {
                // skipped again: a problem
                let detail = match s.get("id") {
                    Some(id) => json!({ "id": id }),
                    None => Value::Null,
                };
                a.new_problems.push((target.clone(), reason.clone(), detail));
                continue;
            }
            if strike == 0 && was_read(&target) {
                self.strikes.insert(target.clone(), 1);
                self.rechecks.push((Instant::now() + RECHECK, target.clone()));
            }
            if used_paths.contains(&target) && !a.reverted.contains(&target) {
                a.reverted.push(target);
            }
        }
        // a file that reads clears its strike and its problem; one that is gone clears too
        let paths: Vec<String> = if read_all { m.paths.clone() } else { read.iter().cloned().collect() };
        for p in paths {
            if !skipped_paths.contains(&p) && !a.reverted.contains(&p) {
                self.strikes.remove(&p);
                a.cleared.push(p);
            }
        }
        if read_all {
            let all: HashSet<&String> = m.paths.iter().collect();
            let gone: Vec<String> = self.strikes.keys().filter(|p| !all.contains(p)).cloned().collect();
            for p in gone {
                self.strikes.remove(&p);
                a.cleared.push(p);
            }
        } else {
            for (p, r) in &m.results {
                if r == "gone" {
                    self.strikes.remove(p);
                    if !a.cleared.contains(p) {
                        a.cleared.push(p.clone());
                    }
                }
            }
        }
        a
    }

    fn apply_unreadable(&mut self, m: Made) -> bool {
        self.applied = m.seq;
        self.whole_applied(&m);
        if self.probe.is_some() {
            self.free(&[m.set], &[m.client]);
            let why = if m.report.get("misnamed").map(|v| !v.is_null()).unwrap_or(false) {
                "The folder holds the world's files only under a name in another case."
            } else {
                "No world was found in the folder."
            };
            self.refuse("not_a_world", why);
            return true;
        }
        let detail = if let Some(mn) = m.report.get("misnamed").filter(|v| !v.is_null()) {
            json!({ "misnamed": mn })
        } else if let Some(wf) = m.report.get("worldFault").filter(|v| !v.is_null()) {
            json!({ "worldFault": wf })
        } else {
            Value::Null
        };
        self.free(&[], &[m.client]);
        self.was_unreadable = true;
        let mut c = self.svc.lock();
        if let Some(w) = c.world_mut(self.key) {
            w.state = WState::Unreadable;
            w.client = None;
        }
        self.svc.update_tools(&mut c);
        c.clear_problems(|p| p.wkey == Some(self.key) && p.path.is_none() && p.reason == "same_world_held");
        c.problem(Some(self.key), None, "world_unreadable", detail);
        c.emit_world(self.key);
        drop(c);
        self.svc.poke();
        false
    }

    /// Only a whole read that succeeds starts the count again, and only where it is applied, never
    /// before a stale check; a files snapshot that succeeds does not (gate 3, G3-S2; gate 4, G3-S2 (a)).
    fn whole_applied(&mut self, m: &Made) {
        if m.whole {
            self.failures = 0;
        }
    }

    fn refuse(&mut self, code: &'static str, msg: &str) {
        let mut c = self.svc.lock();
        c.worlds.retain(|w| w.key != self.key);
        // the folder refused keeps no grant (gate 1, D-S1)
        self.svc.regrant(&mut c);
        drop(c);
        if let Some(p) = self.probe.take() {
            let _ = p.send(Err((code, msg.to_string())));
        }
    }

    /// A whole snapshot takes the old one's place (§2g), or the world becomes `unreadable` (§2d).
    fn apply(&mut self, m: Made) -> bool {
        let analysis = m.analysis.clone().unwrap_or_default();
        let served_new = parse_served(&m.report);
        let svc = self.svc.clone();
        let mut c = svc.lock();
        if c.node_gen != m.gen {
            drop(c);
            self.free(&[m.set], &[m.client]);
            return false;
        }
        self.applied = m.seq;
        self.whole_applied(&m);
        let id = m.id.clone();
        // another held world has this id?
        let other = id.as_deref().and_then(|id| {
            c.worlds.iter().find(|w| w.key != self.key && !w.probing && w.id.as_deref().map(|x| x.eq_ignore_ascii_case(id)).unwrap_or(false)).map(|w| (w.key, w.state))
        });
        if let Some(p) = self.probe.take() {
            match other {
                Some((_, st)) if st != WState::Missing => {
                    drop(c);
                    self.free(&[m.set], &[m.client]);
                    self.probe = Some(p);
                    self.refuse("same_world_held", "A world with this id is held already.");
                    return true;
                }
                _ => {}
            }
            // the held list with this folder in it is written before the hold is answered; a write
            // that fails holds nothing (gate 1, P-S3)
            let mine = HeldEntry { folder: self.folder.clone(), id: m.id.clone(), name: m.name.clone() };
            let mut list: Vec<HeldEntry> = vec![];
            for w in c.listed() {
                if Some(w.key) == other.map(|o| o.0) {
                    list.push(mine.clone());
                } else {
                    list.push(HeldEntry { folder: w.folder.clone(), id: w.id.clone(), name: w.name.clone() });
                }
            }
            if other.is_none() {
                list.push(mine);
            }
            let took_place = other.is_some();
            if svc.kept.save(paths::HELD, &HeldList { worlds: list }).is_err() {
                drop(c);
                self.free(&[m.set], &[m.client]);
                self.probe = Some(p);
                self.refuse("write_failed", "The held list could not be written; the folder is not held.");
                return true;
            }
            match other {
                Some((mk, _)) => {
                    // the missing world's place: its lines and what was allowed always are kept
                    let pos = c.worlds.iter().position(|w| w.key == mk).unwrap(); // found under this same lock, above
                    let old = c.worlds.remove(pos);
                    if let Some(t) = old.worker {
                        let _ = t.send(Cmd::Stop);
                    }
                    c.record_rekey(mk, self.key);
                    for a in c.attachments.iter_mut() {
                        if let Some(s) = a.session.remove(&mk) {
                            a.session.insert(self.key, s);
                        }
                        for w in a.worlds.iter_mut() {
                            if *w == mk {
                                *w = self.key;
                            }
                        }
                        if let Some(n) = a.last_read.remove(&mk) {
                            a.last_read.insert(self.key, n);
                        }
                    }
                    for pr in c.problems.iter_mut() {
                        if pr.wkey == Some(mk) {
                            pr.wkey = Some(self.key);
                        }
                    }
                    if let Some(me) = c.worlds.iter().position(|w| w.key == self.key) {
                        let mine = c.worlds.remove(me);
                        let at = pos.min(c.worlds.len());
                        c.worlds.insert(at, mine);
                    }
                    c.emit(json!({"kind": "world", "gone": old.id}));
                }
                None => {}
            }
            if let Some(w) = c.world_mut(self.key) {
                w.probing = false;
            }
            self.commit(&mut c, &m, &served_new, false);
            let wv = c.world(self.key).map(|w| c.w_json(w)).unwrap_or(Value::Null);
            c.emit_world(self.key);
            self.problems(&mut c, &analysis);
            drop(c);
            svc.poke();
            let _ = p.send(Ok(wv));
            self.after_apply(m, served_new);
            if took_place {
                // the missing world's old path is held no more: it keeps no grant (gate 2, D-S1
                // partly); the child starts again and the worlds are read again, as after a drop
                let mut c = svc.lock();
                svc.regrant(&mut c);
            }
            return false;
        }
        if let Some((_, _)) = other {
            // the id changed to one another held world has: unreadable (§2d)
            if let Some(w) = c.world_mut(self.key) {
                w.state = WState::Unreadable;
                w.client = None;
            }
            svc.update_tools(&mut c);
            c.problem(Some(self.key), None, "same_world_held", json!(null));
            c.emit_world(self.key);
            drop(c);
            self.was_unreadable = true;
            self.free(&[m.set], &[m.client]);
            svc.poke();
            return false;
        }
        // an id that changed to one nobody else holds is simply the world's id from then on
        let old_id = c.world(self.key).and_then(|w| w.id.clone());
        if let (Some(old), Some(new)) = (&old_id, &id) {
            if !old.eq_ignore_ascii_case(new) {
                c.record.drop_world(self.key);
                let kept: Vec<_> = c.always.iter().filter(|e| !e.world.eq_ignore_ascii_case(old)).cloned().collect();
                if kept.len() != c.always.len() {
                    // no request waits on this; a write that fails keeps the list as it is, in
                    // memory and on disk alike, and says so in the log (gate 1, P-S3)
                    if svc.kept.save(paths::ALLOW, &AllowList { always: kept.clone() }).is_ok() {
                        c.always = kept;
                        let v = c.always_json();
                        c.emit(json!({"kind": "allow", "always": v}));
                    } else {
                        crate::logln!("world {}: the allow list could not be written after its id changed", self.key);
                    }
                }
            }
        }
        let lines = if self.was_unreadable && self.used.is_some() { Lines::Whole } else { m.lines.clone() };
        let was_unreadable = std::mem::take(&mut self.was_unreadable);
        self.commit(&mut c, &m, &served_new, was_unreadable);
        if old_id != id && svc.save_held(&c).is_err() {
            crate::logln!("world {}: the held list could not be written after its id changed", self.key);
        }
        // what each file became (§2g)
        if let Some(u) = &self.used {
            change_lines(&mut c, self.key, &u.served, &served_new, &lines, &analysis.reverted);
        }
        self.problems(&mut c, &analysis);
        c.emit_world(self.key);
        drop(c);
        svc.poke();
        self.after_apply(m, served_new);
        false
    }

    /// `was_unreadable`: the world was `unreadable` (not a world, or another world's id) until this
    /// snapshot, whose own problem then clears with it, whatever kind of read made it.
    fn commit(&self, c: &mut super::Core, m: &Made, served: &[Served], was_unreadable: bool) {
        if let Some(w) = c.world_mut(self.key) {
            w.id = m.id.clone();
            w.name = m.name.clone();
            w.state = WState::Ready;
            w.client = Some(m.client);
            w.elements = Some(m.report.get("elements").and_then(Value::as_u64).unwrap_or(served.len() as u64) as usize);
            w.snapshot_at = Some(crate::util::now_iso());
        }
        // the world's id is in the table before the tools holding the new client are used (§2f)
        self.svc.update_tools(c);
        self.svc.node_answered(c);
        // G2-S3's world_unreadable (whole reads failing while the world serves its last snapshot)
        // clears only with a whole read that succeeds (gate 3, G3-S2)
        let clear_unreadable = m.whole || was_unreadable;
        c.clear_problems(|p| p.wkey == Some(self.key) && p.path.is_none() && ((clear_unreadable && p.reason == "world_unreadable") || p.reason == "same_world_held"));
    }

    fn problems(&self, c: &mut super::Core, a: &Analysis) {
        let key = self.key;
        let cleared: HashSet<&String> = a.cleared.iter().collect();
        let fresh: Vec<(String, String)> = a.new_problems.iter().map(|(p, r, _)| (p.clone(), r.clone())).collect();
        c.clear_problems(|p| {
            p.wkey == Some(key)
                && p.path.as_ref().map(|x| cleared.contains(x) || fresh.iter().any(|(fp, fr)| fp == x && fr != &p.reason)).unwrap_or(false)
        });
        for (p, r, d) in &a.new_problems {
            c.problem(Some(key), Some(p), r, d.clone());
        }
    }

    fn after_apply(&mut self, m: Made, served: Vec<Served>) {
        let old = self.used.replace(Used { set: m.set, client: m.client, served });
        let mut sets = vec![];
        let mut clients = vec![];
        if let Some(o) = old {
            clients.push(o.client);
        }
        // sets older than every set still in use
        let keep_from = [Some(m.set), self.latest_set].into_iter().flatten().chain(self.inflight_bases.keys().copied()).min().unwrap_or(m.set);
        for s in self.live_sets.iter().copied().collect::<Vec<_>>() {
            if s < keep_from && s != m.set {
                sets.push(s);
            }
        }
        if m.raw_set != m.set && Some(m.raw_set) != self.latest_set && !self.inflight_bases.contains_key(&m.raw_set) {
            sets.push(m.raw_set);
        }
        self.free(&sets, &clients);
    }

    fn free(&mut self, sets: &[u64], clients: &[u64]) {
        for s in sets {
            self.live_sets.remove(s);
        }
        if sets.is_empty() && clients.is_empty() {
            return;
        }
        if let Some(n) = self.svc.lock().node.clone() {
            let _ = n.send("free", json!({ "sets": sets, "clients": clients }));
        }
    }

    fn free_all(&mut self) {
        let sets: Vec<u64> = self.live_sets.iter().copied().collect();
        let clients: Vec<u64> = self.used.take().map(|u| vec![u.client]).unwrap_or_default();
        self.free(&sets, &clients);
        self.live_sets.clear();
    }
}

impl super::Core {
    /// A world's lines move to another key (a missing world's place taken, §2d).
    pub fn record_rekey(&mut self, from: WKey, to: WKey) {
        self.record.rekey(from, to);
    }
}

fn parse_served(report: &Value) -> Vec<Served> {
    report
        .get("served")
        .and_then(Value::as_array)
        .map(|v| {
            v.iter()
                .filter_map(|s| {
                    Some(Served {
                        path: s.get("path")?.as_str()?.to_string(),
                        typ: s.get("type").cloned().unwrap_or(Value::Null),
                        id: s.get("id").cloned().unwrap_or(Value::Null),
                        name: s.get("name").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The record's change lines from two reports' `served` lists (§2g).
fn change_lines(c: &mut super::Core, key: WKey, old: &[Served], new: &[Served], lines: &Lines, reverted: &[String]) {
    if *lines == Lines::None {
        return;
    }
    let old_by: HashMap<&str, &Served> = old.iter().map(|s| (s.path.as_str(), s)).collect();
    let new_by: HashMap<&str, &Served> = new.iter().map(|s| (s.path.as_str(), s)).collect();
    let element = |s: &Served| {
        let name = if s.name.is_null() { s.id.clone() } else { s.name.clone() };
        json!({"type": s.typ, "id": s.id, "name": name})
    };
    let settled: HashSet<&str> = match lines {
        Lines::Files { read } => read.iter().map(String::as_str).collect(),
        _ => HashSet::new(),
    };
    for s in new {
        match old_by.get(s.path.as_str()) {
            None => {
                c.line(Some(key), "change", json!({"path": s.path, "what": "new", "element": element(s)}));
            }
            Some(_) if settled.contains(s.path.as_str()) && !reverted.contains(&s.path) => {
                c.line(Some(key), "change", json!({"path": s.path, "what": "changed", "element": element(s)}));
            }
            _ => {}
        }
    }
    for s in old {
        if !new_by.contains_key(s.path.as_str()) {
            c.line(Some(key), "change", json!({"path": s.path, "what": "removed", "element": element(s)}));
        }
    }
}

async fn child(svc: &Svc, gen: u64) -> Result<std::sync::Arc<super::node::NodeChild>, NodeErr> {
    let c = svc.lock();
    if c.node_gen != gen {
        return Err(NodeErr::Restarted);
    }
    c.node.clone().ok_or(NodeErr::Restarted)
}

/// A snapshot's read request, queued in `start` (gate 3, G3-M1): the child, where its answer comes,
/// and how many reads it counts as open.
type Sent = Result<(std::sync::Arc<super::node::NodeChild>, oneshot::Receiver<Result<Value, NodeErr>>, i64), NodeErr>;

/// Queues a snapshot's read now, so requests reach the child in the order snapshots start.
fn send_read(svc: &Svc, gen: u64, kind: Kind, base: Option<u64>, set: u64, folder: &std::path::Path) -> Sent {
    let mut c = svc.lock();
    if c.node_gen != gen {
        return Err(NodeErr::Restarted);
    }
    let n = c.node.clone().ok_or(NodeErr::Restarted)?;
    // the folder's final path, as this child was granted it
    let folder = n.spelled(folder).display().to_string();
    match kind {
        Kind::Whole => {
            c.whole_reads += 1;
            c.open_reads += 1;
            let rx = n.send("whole", json!({ "set": set, "folder": folder }));
            Ok((n, rx, 1))
        }
        Kind::Files(list) => {
            let k = list.len() as i64;
            c.file_reads += list.len() as u64;
            c.open_reads += k;
            let rx = n.send("files", json!({ "set": set, "base": base, "folder": folder, "paths": list }));
            Ok((n, rx, k))
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn make(svc: &Svc, gen: u64, seq: u64, sent: Sent, base: Option<u64>, set: u64, client: u64, lines: Lines, whole: bool) -> Made1 {
    let (n, rx, open) = sent.map_err(|e| (seq, e))?;
    let r = n.answer(rx).await;
    svc.lock().open_reads -= open;
    let r = r.map_err(|e| (seq, e))?;
    let paths = str_list(r.get("paths"));
    let mut results = HashMap::new();
    if let Some(o) = r.get("results").and_then(Value::as_object) {
        for (k, v) in o {
            results.insert(k.clone(), v.as_str().unwrap_or("").to_string());
        }
    }
    let r = n.ask("client", json!({ "set": set, "client": client })).await.map_err(|e| (seq, e))?;
    Ok(Made {
        seq,
        gen,
        lines,
        set,
        client,
        report: r.get("report").cloned().unwrap_or(Value::Null),
        id: r.get("id").and_then(Value::as_str).map(str::to_string),
        name: r.get("name").and_then(Value::as_str).map(str::to_string),
        paths,
        results,
        analysis: None,
        raw_set: set,
        base,
        whole,
    })
}

#[allow(clippy::too_many_arguments)]
async fn derive(svc: &Svc, gen: u64, seq: u64, base: u64, from: u64, paths: &[String], set: u64, client: u64, lines: Lines, analysis: Analysis, whole: bool) -> Made1 {
    let n = child(svc, gen).await.map_err(|e| (seq, e))?;
    let r = n.ask("derive", json!({ "set": set, "base": base, "from": from, "paths": paths })).await.map_err(|e| (seq, e))?;
    let all = str_list(r.get("paths"));
    let r = n.ask("client", json!({ "set": set, "client": client })).await.map_err(|e| (seq, e))?;
    Ok(Made {
        seq,
        gen,
        lines,
        set,
        client,
        report: r.get("report").cloned().unwrap_or(Value::Null),
        id: r.get("id").and_then(Value::as_str).map(str::to_string),
        name: r.get("name").and_then(Value::as_str).map(str::to_string),
        paths: all,
        results: HashMap::new(),
        analysis: Some(analysis),
        raw_set: base,
        base: None,
        whole,
    })
}

fn str_list(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// `hold <folder>` (§2d): answered when the folder's first snapshot is whole.
pub async fn hold(svc: &Svc, given: &str) -> HoldAnswer {
    let p = PathBuf::from(given);
    if !p.is_absolute() {
        return Err(("bad_request", "The folder must be given as an absolute path.".into()));
    }
    let final_path = match std::fs::canonicalize(&p) {
        Ok(f) if f.is_dir() => paths::plain(&f),
        _ => return Err(("not_a_world", "That path is not a folder.".into())),
    };
    let data = std::fs::canonicalize(&svc.data_dir).map(|d| paths::plain(&d)).unwrap_or(svc.data_dir.clone());
    if paths::is_within(&final_path, &data) || paths::is_within(&data, &final_path) {
        return Err(("bad_request", "That folder holds the service's own data folder, or lies inside it.".into()));
    }
    #[cfg(windows)]
    let id = crate::win::sec::file_id(&final_path).ok();
    let (tx, rx) = oneshot::channel();
    let key = {
        let mut c = svc.lock();
        if !c.on {
            return Err(("stopped", "OnlyWorlds is stopped.".into()));
        }
        #[cfg(windows)]
        if let Some(id) = id {
            for w in c.listed() {
                if w.state != WState::Missing && crate::win::sec::file_id(&w.final_path).ok() == Some(id) {
                    return Ok(c.w_json(w));
                }
            }
        }
        // Node is given each folder in a spelling of its own; one that cannot be spelled apart from
        // a held folder, naming itself alone, is not held (gate 1, D-S2)
        // a missing world is left out: its folder's id cannot be read, and it is spelled when it
        // returns (gate 2, G2-N1)
        let gone: Vec<PathBuf> = c.worlds.iter().filter(|w| w.state == WState::Missing).map(|w| w.final_path.clone()).collect();
        let mut with: Vec<PathBuf> = super::Service::grants(&c).into_iter().filter(|g| !gone.contains(g)).collect();
        with.push(final_path.clone());
        if let Err((bad, other)) = super::node::spellings(&with, &super::node::same_folder) {
            let other = if bad == final_path { other } else { bad };
            let shown = c.worlds.iter().find(|w| w.final_path == other).map(|w| w.folder.clone()).unwrap_or_else(|| other.display().to_string());
            return Err((
                "bad_request",
                format!("This folder cannot be held beside {shown}: the name of one begins the name of the other, and on this disk no other spelling of this folder's path names it alone."),
            ));
        }
        let k = c.next_world;
        c.next_world += 1;
        c.worlds.push(super::World {
            key: k,
            id: None,
            name: None,
            folder: given.to_string(),
            final_path,
            state: WState::Reading,
            elements: None,
            snapshot_at: None,
            client: None,
            worker: None,
            probing: true,
        });
        svc.ensure_grant(&mut c);
        if c.node.is_none() {
            c.worlds.retain(|w| w.key != k);
            return Err(("unreadable", "The folder could not be read: the reader did not start.".into()));
        }
        k
    };
    spawn(svc.clone(), key, Some(tx));
    match rx.await {
        Ok(r) => r,
        Err(_) => {
            svc.lock().worlds.retain(|w| w.key != key);
            Err(("stopped", "The hold was given up.".into()))
        }
    }
}

/// `drop <world>`: forgets the world, its lines, what was allowed always for it and its questions.
pub fn drop_world(svc: &Svc, id: &str) -> Result<(), (&'static str, String)> {
    let mut c = svc.lock();
    let Some(w) = c.by_id(id) else { return Err(("unknown_world", "No held world has that id.".into())) };
    let key = w.key;
    let wid = w.id.clone();
    // both kept lists are written before anything is forgotten; a write that fails forgets nothing
    // (gate 1, P-S3)
    let always: Vec<_> = c.always.iter().filter(|e| !wid.as_deref().map(|x| e.world.eq_ignore_ascii_case(x)).unwrap_or(false)).cloned().collect();
    let allow_changes = always.len() != c.always.len();
    if allow_changes && svc.kept.save(paths::ALLOW, &AllowList { always: always.clone() }).is_err() {
        return Err(("write_failed", "The allow list could not be written; the world is still held.".into()));
    }
    let held = HeldList { worlds: c.listed().filter(|w| w.key != key).map(|w| HeldEntry { folder: w.folder.clone(), id: w.id.clone(), name: w.name.clone() }).collect() };
    if svc.kept.save(paths::HELD, &held).is_err() {
        // the old state is kept: in memory at once, and on disk by putting the allow list back; a
        // put-back that fails is written again from memory until the data folder takes it (gate 2,
        // P-S3 partly)
        if allow_changes && svc.save_allow(&c).is_err() {
            crate::logln!("the allow list could not be put back after a failed drop; it is written again until it can be");
            svc.save_allow_later();
            return Err(("write_failed", "The held list could not be written; the world is still held. The allow list could not be put back yet: it is written again as soon as the data folder takes it.".into()));
        }
        return Err(("write_failed", "The held list could not be written; the world is still held.".into()));
    }
    svc.close_questions(&mut c, |q| q.world == key);
    c.clear_problems(|p| p.wkey == Some(key));
    let Some(pos) = c.worlds.iter().position(|w| w.key == key) else { return Err(("unknown_world", "No held world has that id.".into())) };
    let w = c.worlds.remove(pos);
    if let Some(t) = w.worker {
        let _ = t.send(Cmd::Stop);
    }
    c.record.drop_world(key);
    if allow_changes {
        c.always = always;
        let v = c.always_json();
        c.emit(json!({"kind": "allow", "always": v}));
    }
    let atts: Vec<String> = c.attachments.iter().map(|a| a.id.clone()).collect();
    for a in &atts {
        if let Some(a) = c.att_mut(a) {
            a.session.remove(&key);
            a.worlds.retain(|k| *k != key);
            a.last_read.remove(&key);
            a.reading.remove(&key);
        }
    }
    svc.update_tools(&mut c);
    // the folder dropped keeps no grant (gate 1, D-S1)
    svc.regrant(&mut c);
    c.emit(json!({"kind": "world", "gone": wid}));
    for a in &atts {
        c.emit_att(a);
    }
    drop(c);
    svc.poke();
    Ok(())
}

/// Whether a changed path's first segment is, folded, `elements`, `spatial` or `world.json`, and is
/// not written so (bundle job §2c: at `@onlyworlds/sdk` 4.237.0 the reader names such a folder or
/// file in its report's `misnamed`).
pub fn misspelled(rel: &str) -> bool {
    let first = rel.split(['/', '\\']).next().unwrap_or("");
    let folded = first.to_ascii_lowercase();
    matches!(folded.as_str(), "elements" | "spatial" | "world.json") && first != folded
}

#[cfg(test)]
mod misspelled_tests {
    #[test]
    fn folded_first_segment_not_written_so() {
        use super::misspelled;
        for yes in ["Elements/", "Elements/event/x.json", "ELEMENTS", "Spatial/", "World.json", "WORLD.JSON"] {
            assert!(misspelled(yes), "{yes}");
        }
        for no in ["elements/", "elements/event/x.json", "spatial/", "world.json", "Element/", "notes/Elements/", "Worlds.json", ""] {
            assert!(!misspelled(no), "{no}");
        }
    }
}
