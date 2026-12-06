//! The Node child (spec §2f): `node.exe` beside the program runs the one JavaScript file (the glue
//! and the SDK). Started hidden, with the service's environment less every `NODE_*` and
//! `OW_SERVICE_*` variable, and no argument but Node's permission switches and the file. Held in a
//! job object that ends it when the service ends.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

#[derive(Debug, Clone)]
pub enum NodeErr {
    /// The child ended by itself while the request waited.
    Ended,
    /// The service ended the child on purpose (a restart for a new grant, Stop, Quit).
    Restarted,
    /// The glue answered with an error.
    Failed(String),
}

pub struct Spec {
    pub node: PathBuf,
    pub glue: PathBuf,
    pub grants: Vec<PathBuf>,
    /// Each grant as Node is given it (`spellings`, checked to name the same folder).
    pub spelled: Vec<(PathBuf, PathBuf)>,
    /// Test build: the one file Node may write (reads.log, §8.3).
    pub write_grant: Option<PathBuf>,
    pub init: Value,
}

pub struct NodeChild {
    pub pid: u32,
    pub grants: Vec<PathBuf>,
    /// Each granted folder as Node is given it (`spellings`).
    spelled: Vec<(PathBuf, PathBuf)>,
    tx: mpsc::UnboundedSender<String>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, NodeErr>>>>>,
    next: AtomicU64,
    planned: Arc<AtomicBool>,
    /// The child has ended and its waiting requests were answered: a later request is answered at
    /// once (gate 1, P-N1). Set under the `pending` lock.
    ended: Arc<AtomicBool>,
    pub answered: Arc<AtomicBool>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
    #[cfg(windows)]
    _job: crate::win::proc::Job,
}

/// Every environment variable passed to the child: the service's own, less `NODE_*` and `OW_SERVICE_*`.
pub fn child_env() -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    std::env::vars_os()
        .filter(|(k, _)| {
            let u = k.to_string_lossy().to_ascii_uppercase();
            !u.starts_with("NODE_") && !u.starts_with("OW_SERVICE_")
        })
        .collect()
}

pub fn args(spec: &Spec) -> Vec<String> {
    let mut a = vec!["--permission".to_string(), format!("--allow-fs-read={}", spec.glue.display())];
    for (_, g) in &spec.spelled {
        a.push(format!("--allow-fs-read={}", g.display()));
    }
    if let Some(w) = &spec.write_grant {
        a.push(format!("--allow-fs-write={}", w.display()));
    }
    a.push(spec.glue.display().to_string());
    a
}

impl NodeChild {
    /// Starts the child. `on_exit` is told once when it ends, with whether the service meant it.
    pub fn start(spec: Spec, on_exit: impl FnOnce(bool) + Send + 'static) -> std::io::Result<Arc<NodeChild>> {
        let mut cmd = tokio::process::Command::new(&spec.node);
        cmd.args(args(&spec))
            .env_clear()
            .envs(child_env())
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        if let Some(dir) = spec.glue.parent() {
            cmd.current_dir(dir);
        }
        #[cfg(windows)]
        cmd.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        #[cfg(windows)]
        let job = crate::win::proc::Job::kill_on_close()?;
        let mut child = cmd.spawn()?;
        let pid = child.id().unwrap_or(0);
        #[cfg(windows)]
        if let Some(h) = child.raw_handle() {
            let _ = job.assign(h as _);
        }
        let mut stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, NodeErr>>>>> = Arc::default();
        let planned = Arc::new(AtomicBool::new(false));
        let ended = Arc::new(AtomicBool::new(false));
        let answered = Arc::new(AtomicBool::new(false));
        let (kill_tx, kill_rx) = oneshot::channel::<()>();

        tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
        let (p2, a2) = (pending.clone(), answered.clone());
        let reader = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                a2.store(true, Ordering::SeqCst);
                let Some(id) = v.get("id").and_then(Value::as_u64) else { continue };
                let waiter = p2.lock().unwrap().remove(&id);
                if let Some(w) = waiter {
                    let r = if v.get("ok") == Some(&Value::Bool(true)) {
                        Ok(v.get("r").cloned().unwrap_or(Value::Null))
                    } else {
                        Err(NodeErr::Failed(v.pointer("/error/message").and_then(Value::as_str).unwrap_or("").to_string()))
                    };
                    let _ = w.send(r);
                }
            }
        });
        let (p3, pl3, e3) = (pending.clone(), planned.clone(), ended.clone());
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => { let _ = child.start_kill(); let _ = child.wait().await; }
            }
            let _ = reader.await;
            let meant = pl3.load(Ordering::SeqCst);
            let err = if meant { NodeErr::Restarted } else { NodeErr::Ended };
            {
                let mut p = p3.lock().unwrap();
                e3.store(true, Ordering::SeqCst);
                for (_, w) in p.drain() {
                    let _ = w.send(Err(err.clone()));
                }
            }
            on_exit(meant);
        });
        let me = Arc::new(NodeChild {
            pid,
            grants: spec.grants.clone(),
            spelled: spec.spelled.clone(),
            tx,
            pending,
            next: AtomicU64::new(1),
            planned,
            ended,
            answered,
            kill: Mutex::new(Some(kill_tx)),
            #[cfg(windows)]
            _job: job,
        });
        // the first request carries the hold-open switch (§2f)
        let _ = me.send("init", spec.init);
        Ok(me)
    }

    /// Queues one request now (so requests made under one lock reach the child in that order) and
    /// returns where its answer will come.
    pub fn send(&self, op: &str, mut body: Value) -> oneshot::Receiver<Result<Value, NodeErr>> {
        let (tx, rx) = oneshot::channel();
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        if let Value::Object(m) = &mut body {
            m.insert("id".into(), json!(id));
            m.insert("op".into(), json!(op));
        }
        {
            let mut p = self.pending.lock().unwrap();
            if self.ended.load(Ordering::SeqCst) {
                let _ = tx.send(Err(if self.planned.load(Ordering::SeqCst) { NodeErr::Restarted } else { NodeErr::Ended }));
                return rx;
            }
            p.insert(id, tx);
        }
        let line = body.to_string() + "\n";
        if self.tx.send(line).is_err() {
            if let Some(w) = self.pending.lock().unwrap().remove(&id) {
                let _ = w.send(Err(if self.planned.load(Ordering::SeqCst) { NodeErr::Restarted } else { NodeErr::Ended }));
            }
        }
        rx
    }

    pub async fn ask(&self, op: &str, body: Value) -> Result<Value, NodeErr> {
        self.answer(self.send(op, body)).await
    }

    /// The answer to a request already queued by `send`.
    pub async fn answer(&self, rx: oneshot::Receiver<Result<Value, NodeErr>>) -> Result<Value, NodeErr> {
        match rx.await {
            Ok(r) => r,
            Err(_) => Err(if self.planned.load(Ordering::SeqCst) { NodeErr::Restarted } else { NodeErr::Ended }),
        }
    }

    /// A folder as this child was granted it (the same folder, in Node's spelling).
    pub fn spelled(&self, p: &std::path::Path) -> PathBuf {
        self.spelled.iter().find(|(x, _)| x == p).map(|(_, s)| s.clone()).unwrap_or_else(|| p.to_path_buf())
    }

    /// Ends the child on purpose: its waiting requests get `Restarted`.
    pub fn end(&self) {
        self.planned.store(true, Ordering::SeqCst);
        if let Some(k) = self.kill.lock().unwrap().take() {
            let _ = k.send(());
        }
    }
}

/// Node's own spelling of each granted folder (§2f). Node v26.14.0's permission model refuses to
/// read a granted folder itself (not its children) when its path is a strict prefix of another
/// grant's (`…\world` beside `…\world2`): measured, see the report. The folder is the same on
/// disk however its letters' case is written, so where two grants would share such a prefix the
/// shorter one is given another case: first its drive letter, then a letter of its own name. The
/// grant and the glue's reads use the same spelling; nothing is granted beyond the folders.
///
/// A spelling other than the path itself is kept only when `same` says it names the same folder
/// (by its file id: in a case-sensitive folder or share another case can be another folder; gate
/// 1, D-S2). When no spelling passes, the answer is the path that has none and the granted folder
/// its own name begins, or that begins its own.
pub fn spellings(paths: &[PathBuf], same: &dyn Fn(&std::path::Path, &std::path::Path) -> bool) -> Result<Vec<(PathBuf, PathBuf)>, (PathBuf, PathBuf)> {
    fn conflict(a: &str, b: &str) -> bool {
        let strict = |s: &str, p: &str| s.len() > p.len() && s.starts_with(p) && !s[p.len()..].starts_with('\\');
        strict(a, b) || strict(b, a)
    }
    fn variants(p: &str) -> Vec<String> {
        let mut out = vec![p.to_string()];
        let flip = |c: char| if c.is_ascii_uppercase() { c.to_ascii_lowercase() } else { c.to_ascii_uppercase() };
        let mut base = vec![p.to_string()];
        let b = p.as_bytes();
        if b.len() > 1 && b[1] == b':' && (b[0] as char).is_ascii_alphabetic() {
            let mut s = String::new();
            s.push(flip(b[0] as char));
            s.push_str(&p[1..]);
            out.push(s.clone());
            base.push(s);
        }
        let last = p.rfind('\\').map(|i| i + 1).unwrap_or(0);
        for i in last..p.len() {
            let c = p.as_bytes()[i] as char;
            if c.is_ascii_alphabetic() {
                for b in &base {
                    let mut s = b.clone();
                    s.replace_range(i..i + 1, &flip(c).to_string());
                    out.push(s);
                }
            }
        }
        out
    }
    let mut sorted: Vec<&PathBuf> = paths.iter().collect();
    sorted.sort_by_key(|p| std::cmp::Reverse(p.as_os_str().len()));
    let mut chosen: Vec<(PathBuf, String)> = vec![];
    for p in sorted {
        let s = p.display().to_string();
        let free = |v: &String| chosen.iter().all(|(_, c)| !conflict(v, c));
        let pick = variants(&s).into_iter().find(|v| free(v) && (*v == s || same(p, std::path::Path::new(v))));
        match pick {
            Some(v) => chosen.push((p.clone(), v)),
            None => {
                let other = chosen.iter().find(|(_, c)| conflict(&s, c)).map(|(o, _)| o.clone()).unwrap_or_default();
                return Err((p.clone(), other));
            }
        }
    }
    Ok(chosen.into_iter().map(|(p, s)| (p, PathBuf::from(s))).collect())
}

/// Whether two spellings name the same folder on disk, by its volume and file id.
#[cfg(windows)]
pub fn same_folder(a: &std::path::Path, b: &std::path::Path) -> bool {
    matches!((crate::win::sec::file_id(a), crate::win::sec::file_id(b)), (Ok(x), Ok(y)) if x == y)
}
#[cfg(not(windows))]
pub fn same_folder(_: &std::path::Path, _: &std::path::Path) -> bool {
    true
}

#[cfg(test)]
mod spelling_tests {
    use super::*;
    #[test]
    fn prefixes_get_another_case() {
        let a = PathBuf::from(r"C:\w\world");
        let b = PathBuf::from(r"C:\w\world2");
        let c = PathBuf::from(r"C:\w\world22");
        let d = PathBuf::from(r"C:\w\world\inner");
        let s = spellings(&[a.clone(), b.clone(), c.clone(), d.clone()], &|_, _| true).unwrap();
        let get = |p: &PathBuf| s.iter().find(|(x, _)| x == p).unwrap().1.display().to_string();
        let all: Vec<String> = [&a, &b, &c, &d].iter().map(|p| get(p)).collect();
        for x in &all {
            for y in &all {
                if x != y {
                    assert!(!(y.len() > x.len() && y.starts_with(x.as_str()) && !y[x.len()..].starts_with('\\')), "{x} prefixes {y}");
                }
            }
        }
        // each spelling is the same path, case aside
        for (p, sp) in &s {
            assert!(p.display().to_string().eq_ignore_ascii_case(&sp.display().to_string()));
        }
        // with no prefix, nothing changes
        let s = spellings(&[PathBuf::from(r"C:\a\one"), PathBuf::from(r"C:\a\two")], &|_, _| true).unwrap();
        assert!(s.iter().all(|(p, sp)| p == sp));
        // a spelling that is another folder is not taken; with none left, the clash is named
        let r = spellings(&[a.clone(), b.clone(), c.clone()], &|_, _| false);
        assert_eq!(r.unwrap_err(), (b.clone(), c.clone()));
        let s = spellings(&[PathBuf::from(r"C:\a\one"), PathBuf::from(r"C:\a\two")], &|_, _| false).unwrap();
        assert!(s.iter().all(|(p, sp)| p == sp));
    }
}
