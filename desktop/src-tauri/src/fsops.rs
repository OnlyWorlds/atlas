//! The adapter's native side (§2b, §8): the shell's own commands, never the fs
//! plugin. Every command checks the calling window (the main window, on the
//! app's own origin), its token, and each child name; every path is resolved
//! through the disk and refused outside its grant. Writes are staged beside the
//! destination and committed whole at `close` (the File System standard).

use crate::errors::{map_io, FsError, FsResult, Op};
use crate::grants::{disk, random_hex, within, Entry, GrantKind, Guard, StagingJournal, Store, Unresolved};
use crate::links;
use crate::names::{is_staging_name, valid_child_name};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
#[cfg(windows)]
use std::os::windows::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, Webview};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

#[cfg(windows)]
const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

// ---- the disk's readings, on each system ----

/// A link of any kind, read without following it: on Windows a reparse point (junction, link,
/// mount point), elsewhere a symbolic link. A link is followed only to see where it leads.
#[cfg(windows)]
pub(crate) fn is_link(lm: &fs::Metadata) -> bool {
    lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}
#[cfg(not(windows))]
pub(crate) fn is_link(lm: &fs::Metadata) -> bool {
    lm.file_type().is_symlink()
}

/// A file this app may not write: on Windows its read-only attribute; elsewhere the kernel's own
/// verdict on writing it (`faccessat`, `W_OK`, with this process's effective ids: the mode, every
/// group, an ACL, a read-only volume, an immutable file), and on macOS also the flags of a file
/// the Finder locked or made append-only, which a replace would be refused by. So a locked file is
/// refused when the write opens, as on Windows, never after its bytes were staged.
#[cfg(windows)]
fn is_read_only(_p: &Path, m: &fs::Metadata) -> bool {
    m.file_attributes() & FILE_ATTRIBUTE_READONLY != 0
}
#[cfg(not(windows))]
fn is_read_only(p: &Path, m: &fs::Metadata) -> bool {
    locked_flags(m) || !kernel_lets_write(p)
}

/// `faccessat(W_OK, AT_EACCESS)`: false only when the kernel refuses writing (`EACCES`, `EPERM`,
/// `EROFS`, `ETXTBSY`); another error (the file gone since) leaves the write's own open to say it.
#[cfg(not(windows))]
fn kernel_lets_write(p: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(p.as_os_str().as_bytes()) else { return true };
    // SAFETY: a NUL-terminated path; faccessat only reads it.
    if unsafe { libc::faccessat(libc::AT_FDCWD, c.as_ptr(), libc::W_OK, libc::AT_EACCESS) } == 0 {
        return true;
    }
    let e = std::io::Error::last_os_error().raw_os_error();
    !matches!(e, Some(libc::EACCES) | Some(libc::EPERM) | Some(libc::EROFS) | Some(libc::ETXTBSY))
}

/// macOS's file flags that refuse a replace: locked (`uchg`, `schg`) or append-only (`uappnd`,
/// `sappnd`). Linux's own (`chattr +i`) reaches `faccessat` as `EPERM`.
#[cfg(target_os = "macos")]
const LOCKED_FLAGS: u32 = 0x0000_0002 | 0x0000_0004 | 0x0002_0000 | 0x0004_0000; // UF_IMMUTABLE | UF_APPEND | SF_IMMUTABLE | SF_APPEND

#[cfg(target_os = "macos")]
fn locked_flags(m: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    m.st_flags() & LOCKED_FLAGS != 0
}
#[cfg(all(not(windows), not(target_os = "macos")))]
fn locked_flags(_m: &fs::Metadata) -> bool {
    false
}

/// The staged file, made new beside the destination. Off Windows it is made with the destination's
/// permission bits (the umask can only narrow them), so while the write is open its bytes are never
/// readable by more people than the destination's; the commit still sets the mode where it differs.
/// Windows makes it as before.
fn open_staging(staging: &Path, _dest: &fs::Metadata) -> std::io::Result<fs::File> {
    let mut o = fs::OpenOptions::new();
    o.read(true).write(true).create_new(true);
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        o.mode(_dest.permissions().mode() & 0o777);
    }
    o.open(staging)
}

/// What a listing shows: a regular file, a folder or a link, and nothing else (off Windows a FIFO,
/// a socket or a device is skipped: reading one could wait forever). Windows lists every entry,
/// as before.
#[cfg(windows)]
fn listable(_lm: &fs::Metadata) -> bool {
    true
}
#[cfg(not(windows))]
fn listable(lm: &fs::Metadata) -> bool {
    let t = lm.file_type();
    t.is_file() || t.is_dir() || t.is_symlink()
}

/// What a link may lead to, or a handle may name, to be read or written: a regular file or a folder
/// (off Windows; on Windows everything the disk follows to is one of the two).
#[cfg(windows)]
fn plain(_m: &fs::Metadata) -> bool {
    true
}
#[cfg(not(windows))]
fn plain(m: &fs::Metadata) -> bool {
    m.is_file() || m.is_dir()
}

pub struct Writer {
    dest: PathBuf,
    staging: PathBuf,
    file: Option<fs::File>,
    rec: PathBuf,
}

pub struct Fs {
    pub store: Mutex<Store>,
    writers: Mutex<HashMap<String, Open>>,
    pub journal: StagingJournal,
    /// Each grant's places among the threads that may wait for a disk (`SHARE`).
    shares: Mutex<HashMap<String, Arc<Semaphore>>>,
}

/// An open write: the grant it is in, and the write under a lock of its own, so one that waits for its
/// drive holds up no other. None in it: closed.
#[derive(Clone)]
struct Open {
    grant: String,
    write: Arc<Mutex<Option<Writer>>>,
}

/// How many threads may wait for the disk of one folder. The runtime gives 512 in all, and every folder's
/// commands need them: without this a large world on a drive that never answers takes them all.
const SHARE: usize = 64;

/// All the store is asked before the disk is: what a token names, and the guard. The disk's answers are
/// taken from here, with the store let go: a drive that never answers then holds up its own commands alone.
pub struct Asked {
    pub entry: Entry,
    at: Unresolved,
    guard: Guard,
}

impl Asked {
    /// The path on disk, refused unless the disk resolves it inside its grant.
    pub fn on_disk(&self) -> FsResult<(PathBuf, GrantKind, bool)> {
        self.at.resolve(&self.guard)
    }

    pub fn guard(&self) -> &Guard {
        &self.guard
    }

    /// Where an entry of the grant is on disk; none when that cannot be told, or a link leads to another computer,
    /// which is not asked.
    fn leads(&self, p: &Path) -> Option<PathBuf> {
        links::road(self.at.root(), p).ok()
    }

    /// A reparse point (junction, link, mount point) is followed only to see where
    /// it leads: an entry that leads out of its grant is never given a token.
    fn leads_inside(&self, p: &Path) -> Option<PathBuf> {
        self.leads(p).filter(|c| within(self.at.root(), c))
    }

    /// The folder the token names, as a directory on disk.
    fn dir(&self) -> FsResult<PathBuf> {
        let (p, gk, is_root) = self.on_disk()?;
        if gk == GrantKind::File && is_root {
            return Err(FsError::type_mismatch());
        }
        match fs::metadata(disk(&p)) {
            Ok(m) if m.is_dir() => Ok(p),
            Ok(_) => Err(FsError::type_mismatch()),
            Err(e) => Err(map_io(Op::List, &e)),
        }
    }
}

/// Whoever has the app's `Fs`: a command's view, and in the tests the thing itself.
pub trait HasFs: Clone + Send + 'static {
    fn fs(&self) -> &Fs;
}
impl HasFs for Webview {
    fn fs(&self) -> &Fs {
        self.state::<Fs>().inner()
    }
}

/// How long the app's leaving waits for its open writes to be cleared away.
const ABANDON: Duration = Duration::from_secs(2);

impl Fs {
    pub fn new(store: Store, journal: StagingJournal) -> Fs {
        Fs { store: Mutex::new(store), writers: Mutex::default(), journal, shares: Mutex::default() }
    }

    fn share(&self, grant: String) -> Arc<Semaphore> {
        self.shares.lock().unwrap().entry(grant).or_insert_with(|| Arc::new(Semaphore::new(SHARE))).clone()
    }

    /// The share of the folder a token names, one of the vault's too; None for a token nobody knows.
    pub fn share_of(&self, token: &str) -> Option<Arc<Semaphore>> {
        let grant = self.store.lock().unwrap().entry(token).ok()?.grant;
        Some(self.share(grant))
    }

    fn share_of_write(&self, id: &str) -> Option<Arc<Semaphore>> {
        let grant = self.writers.lock().unwrap().get(id)?.grant.clone();
        Some(self.share(grant))
    }

    pub fn asked(&self, token: &str) -> FsResult<Asked> {
        let store = self.store.lock().unwrap();
        let entry = store.entry(token)?;
        Ok(Asked { at: store.unresolved(&entry)?, guard: store.guard().clone(), entry })
    }

    /// The same for a token of the vault; None when the vault does not hold it.
    pub fn asked_of_vault(&self, vt: &str) -> Option<Asked> {
        let store = self.store.lock().unwrap();
        let entry = store.load(vt)?;
        Some(Asked { at: store.unresolved(&entry).ok()?, guard: store.guard().clone(), entry })
    }

    /// A token for each path under the grant, and what is there.
    fn mint(&self, grant: &str, there: Vec<(Vec<String>, GrantKind)>) -> Vec<String> {
        let mut store = self.store.lock().unwrap();
        there.into_iter().map(|(rel, kind)| store.mint(Entry { grant: grant.into(), rel, kind: Some(kind) })).collect()
    }

    fn writer(&self, id: &str, close: bool) -> FsResult<Arc<Mutex<Option<Writer>>>> {
        let mut ws = self.writers.lock().unwrap();
        let w = if close { ws.remove(id) } else { ws.get(id).cloned() };
        w.map(|o| o.write).ok_or_else(closed)
    }

    /// Every open write abandoned (the app is leaving): its staging file goes, the old file stays. One whose
    /// drive does not answer in time, or refuses, is left: its record stays, and a later start removes the file.
    pub fn abandon_all(&self) {
        let ws: Vec<_> = self.writers.lock().unwrap().drain().map(|(_, o)| o.write).collect();
        let (tx, done) = std::sync::mpsc::channel();
        for w in ws {
            let (tx, journal) = (tx.clone(), self.journal.clone());
            let _ = std::thread::Builder::new().spawn(move || {
                if let Some(mut wr) = w.lock().unwrap().take() {
                    wr.file.take();
                    journal.clear(&wr.staging, &wr.rec);
                }
                drop(tx);
            });
        }
        drop(tx);
        // nothing is sent: the wait ends when the last of them has let go of its end, or at its time
        let _: Result<(), _> = done.recv_timeout(ABANDON);
    }
}

fn closed() -> FsError {
    FsError::new("TypeError", "This write is closed.")
}

#[derive(Serialize)]
pub struct Desc {
    pub token: String,
    pub name: String,
    pub kind: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    kind: &'static str,
    size: u64,
    last_modified: u64,
    name: String,
}

/// Only the `atlas` view on the app's own origin reaches a port command (§8, job 2's §2b: the
/// `chrome` view and the second windows have none; their capabilities grant none either).
pub fn atlas_only(w: &Webview) -> FsResult<()> {
    if w.label() != crate::panel::ATLAS {
        return Err(FsError::not_allowed("This window has no access to the app's commands."));
    }
    match w.url() {
        Ok(u) if crate::shell::is_app_origin(&u) => Ok(()),
        _ => Err(FsError::not_allowed("This page has no access to the app's commands.")),
    }
}

fn mtime_ms(m: &fs::Metadata) -> u64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn file_name_of(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

#[tauri::command]
pub async fn fs_child(webview: Webview, token: String, name: String, kind: String, create: bool) -> FsResult<Desc> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    apart_in(share, move || child(&webview.state::<Fs>(), &token, name, &kind, create)).await
}

fn child(fsx: &Fs, token: &str, name: String, kind: &str, create: bool) -> FsResult<Desc> {
    if !valid_child_name(&name) || is_staging_name(&name) {
        return Err(FsError::bad_name());
    }
    let want_dir = match kind {
        "directory" => true,
        "file" => false,
        _ => return Err(FsError::new("TypeError", "kind must be file or directory")),
    };
    let asked = fsx.asked(token)?;
    let child = asked.dir()?.join(&name);
    if asked.guard.touches_app(&child) {
        return Err(FsError::outside()); // the app's own folders (MUST-1)
    }
    let mut lm = fs::symlink_metadata(disk(&child));
    if create && !want_dir && lm.is_err() && asked.guard.guards_beside_exe(&child) {
        return Err(FsError::beside_exe()); // nothing planted beside the exe (P18)
    }
    if create && lm.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        let made = if want_dir {
            fs::create_dir(disk(&child))
        } else {
            fs::OpenOptions::new().write(true).create_new(true).open(disk(&child)).map(|_| ())
        };
        // made by somebody else in between is there all the same
        if let Err(e) = made.or_else(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { Ok(()) } else { Err(e) }) {
            return Err(map_io(Op::Create, &e));
        }
        lm = fs::symlink_metadata(disk(&child));
    }
    let lm = lm.map_err(|e| map_io(Op::List, &e))?;
    let there = if is_link(&lm) { asked.leads_inside(&child).ok_or_else(FsError::outside)? } else { child.clone() };
    let m = fs::metadata(disk(&there)).map_err(|e| map_io(Op::List, &e))?;
    if m.is_dir() != want_dir || !plain(&m) {
        return Err(FsError::type_mismatch());
    }
    // the disk's spelling of the name (another case may have been asked for)
    let disk_name = if is_link(&lm) { name } else { asked.leads(&child).map(|c| file_name_of(&c)).unwrap_or(name) };
    let mut rel = asked.entry.rel.clone();
    rel.push(disk_name.clone());
    let kind = GrantKind::of(&m);
    let t = fsx.mint(&asked.entry.grant, vec![(rel, kind)]).remove(0);
    Ok(Desc { token: t, name: disk_name, kind: kind.name() })
}

#[tauri::command]
pub async fn fs_list(webview: Webview, token: String) -> FsResult<Vec<Desc>> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    apart_in(share, move || list(&webview.state::<Fs>(), &token)).await
}

fn list(fsx: &Fs, token: &str) -> FsResult<Vec<Desc>> {
    let asked = fsx.asked(token)?;
    let mut found = vec![];
    let rd = fs::read_dir(disk(&asked.dir()?)).map_err(|e| map_io(Op::List, &e))?;
    for de in rd {
        let de = de.map_err(|e| map_io(Op::List, &e))?;
        let name = de.file_name().to_string_lossy().to_string();
        if is_staging_name(&name) {
            continue;
        }
        let p = de.path();
        if asked.guard.touches_app(&p) || asked.guard.holds_app(&p) {
            continue; // the app's own folders are never listed (MUST-1)
        }
        let Ok(lm) = fs::symlink_metadata(disk(&p)) else { continue };
        if !listable(&lm) {
            continue; // off Windows: a FIFO, a socket or a device is not listed
        }
        let kind = if is_link(&lm) {
            // a link that leads out of the grant is not listed
            let Some(there) = asked.leads_inside(&p) else { continue };
            match fs::metadata(disk(&there)) { Ok(m) if plain(&m) => GrantKind::of(&m), _ => continue }
        } else {
            GrantKind::of(&lm)
        };
        found.push((name, kind));
    }
    let there = found.iter().map(|(name, kind)| (asked.entry.rel.iter().chain([name]).cloned().collect(), *kind)).collect();
    Ok(fsx.mint(&asked.entry.grant, there).into_iter().zip(found).map(|(token, (name, kind))| Desc { token, name, kind: kind.name() }).collect())
}

#[tauri::command]
pub async fn fs_stat(webview: Webview, token: String) -> FsResult<Stat> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    apart_in(share, move || stat(&webview.state::<Fs>(), &token)).await
}

fn stat(fsx: &Fs, token: &str) -> FsResult<Stat> {
    let p = place(fsx, token)?;
    let m = fs::metadata(disk(&p)).map_err(|e| map_io(Op::Read, &e))?;
    Ok(Stat { kind: GrantKind::of(&m).name(), size: m.len(), last_modified: mtime_ms(&m), name: file_name_of(&p) })
}

/// A file's stat and its bytes, put at the end of `body`; `body` is as it was when the file cannot be read.
/// Between its parts it asks whether anyone still waits, so a reading given up on lets go of the file.
fn read_onto(p: &Path, body: &mut Vec<u8>, given_up: impl Fn() -> bool) -> FsResult<Stat> {
    const PART: u64 = 4 << 20;
    let m = fs::metadata(disk(p)).map_err(|e| map_io(Op::Read, &e))?;
    if m.is_dir() || !plain(&m) {
        return Err(FsError::type_mismatch());
    }
    let mut f = fs::File::open(disk(p)).map_err(|e| map_io(Op::Read, &e))?;
    let from = body.len();
    body.reserve(m.len() as usize);
    loop {
        disk(p);
        let part = if given_up() { Err(FsError::abort()) } else { (&mut f).take(PART).read_to_end(body).map_err(|e| map_io(Op::Read, &e)) };
        match part {
            Ok(0) => break,
            Ok(_) => {}
            Err(e) => {
                body.truncate(from);
                return Err(e);
            }
        }
    }
    Ok(Stat { kind: "file", size: (body.len() - from) as u64, last_modified: mtime_ms(&m), name: file_name_of(p) })
}

/// The disk's work on a thread of its own. The runtime's workers are as many as the processor's cores and every
/// other command needs them: a drive that answers late must never hold one.
pub async fn apart<T: Send + 'static>(f: impl FnOnce() -> FsResult<T> + Send + 'static) -> FsResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| FsError::new("UnknownError", e.to_string()))?
}

/// The same, in the share of its folder: when that is taken up, it waits here, and holds no thread.
pub async fn apart_in<T: Send + 'static>(share: Option<Arc<Semaphore>>, f: impl FnOnce() -> FsResult<T> + Send + 'static) -> FsResult<T> {
    let place = match share {
        Some(s) => s.acquire_owned().await.ok(),
        None => None, // a token nobody knows: refused without the disk
    };
    apart(move || {
        let _place = place;
        f()
    })
    .await
}

/// One file: a header (u32 length, then JSON of the stat) and the file's bytes.
#[tauri::command]
pub async fn fs_read(webview: Webview, token: String) -> FsResult<Response> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    apart_in(share, move || {
        let file = webview.state::<Fs>().asked(&token)?;
        let mut bytes = vec![];
        let stat = read_onto(&file.on_disk()?.0, &mut bytes, || false)?;
        Ok(Response::new(frame(&serde_json::to_vec(&stat).unwrap(), &bytes)))
    })
    .await
}

/// How many files one call of `fs_read_many` takes, as the adapter sends them.
const MANY_FILES: usize = 256;
/// What one answer of it holds at most, one file larger than it alone excepted.
const MANY_BYTES: u64 = 8 << 20;
/// How long it goes on taking files: one asked for after this is left for the next call.
const MANY_TIME: Duration = Duration::from_millis(250);
/// How long it waits for the files it took. One that has not answered by then (a cloud drive fetching it, a drive
/// that sleeps) is left to a call of its own, so the others never wait for it.
const MANY_WAIT: Duration = Duration::from_millis(1000);
/// How many files are read side by side: a scanner that looks at each file is waited for in all of them at once.
const MANY_HANDS: usize = 8;

/// What became of one of the files asked for together.
enum Row {
    Read(Stat, Vec<u8>),
    Failed(FsError),
    /// Not taken, for its size or the time: ask again.
    Later,
    /// Taken and not answered in time, or its folder's share is taken up: ask for it alone.
    Slow,
}

/// Where one of the files is, and the place its reading takes in its folder's share.
type Found = (PathBuf, Option<OwnedSemaphorePermit>);

/// `n` files, each as `fs_read` reads it, `find` telling where each one is, or its row when it is not to be read.
/// A row for each, in the order asked.
fn read_many(n: usize, find: impl Fn(usize) -> Result<Found, Row> + Send + Sync + 'static, most: u64, time: Duration, wait: Duration) -> Vec<Row> {
    let from = Instant::now();
    let find = Arc::new(find);
    let (next, sum, over) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicU64::new(0)), Arc::new(AtomicBool::new(false)));
    let (tx, rx) = std::sync::mpsc::channel::<(usize, Row)>();
    let taker = next.clone();
    let done = over.clone();
    let hand = move || loop {
        let i = taker.fetch_add(1, Ordering::Relaxed);
        if i >= n {
            return;
        }
        let read = || -> FsResult<Row> {
            // the first is read whatever its size and the time, so every call gets on
            if i > 0 && from.elapsed() > time {
                return Ok(Row::Later);
            }
            let (p, _place) = match find(i) {
                Ok(found) => found,
                Err(row) => return Ok(row),
            };
            let size = fs::metadata(disk(&p)).map(|m| m.len()).unwrap_or(0);
            let fits = |s: u64| (i == 0 || s + size <= most).then_some(s + size);
            if sum.fetch_update(Ordering::Relaxed, Ordering::Relaxed, fits).is_err() {
                return Ok(Row::Later);
            }
            let mut bytes = vec![];
            read_onto(&p, &mut bytes, || done.load(Ordering::Relaxed)).map(|stat| Row::Read(stat, bytes))
        };
        if tx.send((i, read().unwrap_or_else(Row::Failed))).is_err() {
            return;
        }
    };
    // not joined: one that a drive holds up ends by itself, with nobody waiting for it
    let hands = (0..MANY_HANDS.min(n)).filter(|_| std::thread::Builder::new().spawn(hand.clone()).is_ok()).count();
    if hands == 0 {
        hand(); // no thread to be had: read here
    } else {
        drop(hand);
    }
    let mut rows: Vec<Row> = (0..n).map(|_| Row::Slow).collect();
    for _ in 0..n {
        match rx.recv_timeout(wait.saturating_sub(from.elapsed())) {
            Ok((i, row)) => rows[i] = row,
            Err(_) => break,
        }
    }
    over.store(true, Ordering::Relaxed);
    // no more are taken from here on; those nobody took are asked for again, not one by one
    let taken = next.swap(n, Ordering::Relaxed).min(n);
    rows[taken..].fill_with(|| Row::Later);
    rows
}

/// Several files in one call: a header (u32 length, then a JSON row for each token, in order) and the bytes of
/// those that were read, one after another. A row is the file's stat, `error` (what `fs_read` would refuse with),
/// `later` (ask again) or `slow` (ask for it alone; it says which folder it is in, by the grant's own number, so
/// that files of one folder asked for alone hold up no other's).
#[tauri::command]
pub async fn fs_read_many(webview: Webview, tokens: Vec<String>) -> FsResult<Response> {
    atlas_only(&webview)?;
    if tokens.len() > MANY_FILES {
        return Err(FsError::not_allowed("Too many files in one call."));
    }
    apart(move || {
        let fsx = webview.state::<Fs>();
        let (files, guard) = {
            let store = fsx.store.lock().unwrap();
            let files: Vec<_> = tokens.iter().map(|t| store.entry(t).and_then(|e| Ok((store.unresolved(&e)?, e.grant)))).collect();
            (files, store.guard().clone())
        };
        let grants: Vec<_> = files.iter().map(|f| f.as_ref().map(|(_, g)| g.clone()).unwrap_or_default()).collect();
        let files: Vec<_> = files.into_iter().map(|f| f.map(|(at, grant)| (at, fsx.share(grant)))).collect();
        let find = move |i: usize| -> Result<Found, Row> {
            let (at, share) = files[i].as_ref().map_err(|e| Row::Failed(e.clone()))?;
            let place = share.clone().try_acquire_owned().map_err(|_| Row::Slow)?;
            Ok((at.resolve(&guard).map_err(Row::Failed)?.0, Some(place)))
        };
        let mut body = vec![];
        let head: Vec<Value> = read_many(tokens.len(), find, MANY_BYTES, MANY_TIME, MANY_WAIT)
            .into_iter()
            .zip(grants)
            .map(|(row, grant)| match row {
                Row::Read(stat, bytes) => {
                    body.extend_from_slice(&bytes);
                    json!(stat)
                }
                Row::Failed(e) => json!({ "error": e }),
                Row::Later => json!({ "later": true }),
                Row::Slow => json!({ "slow": grant }),
            })
            .collect();
        Ok(Response::new(frame(&serde_json::to_vec(&head).unwrap(), &body)))
    })
    .await
}

pub(crate) fn frame(head: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + head.len() + body.len());
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(head);
    out.extend_from_slice(body);
    out
}

#[tauri::command]
pub async fn fs_remove(webview: Webview, token: String, name: String, recursive: bool) -> FsResult<()> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    let (app, gone) = (webview.app_handle().clone(), PathBuf::from(&name));
    apart_in(share, move || remove(&webview.state::<Fs>(), &token, &name, recursive)).await?;
    crate::tools::atlas_wrote(&app, &gone);
    Ok(())
}

fn remove(fsx: &Fs, token: &str, name: &str, recursive: bool) -> FsResult<()> {
    if !valid_child_name(name) || is_staging_name(name) {
        return Err(FsError::bad_name());
    }
    let asked = fsx.asked(token)?;
    let child = asked.dir()?.join(name);
    // the app's own folders: never removed, nor anything that holds one (MUST-1)
    {
        let on_disk = asked.leads(&child).unwrap_or_else(|| child.clone());
        if asked.guard.touches_app(&on_disk) || asked.guard.holds_app(&on_disk) {
            return Err(FsError::outside());
        }
        // beside the exe: its own file, an .exe or a .dll, and the folder holding the exe (P18)
        if asked.guard.guards_beside_exe(&on_disk) || asked.guard.holds_exe(&on_disk) {
            return Err(FsError::beside_exe());
        }
    }
    let lm = fs::symlink_metadata(disk(&child)).map_err(|e| map_io(Op::Remove, &e))?;
    // a link that leads out of the grant is not the page's to name (it is never listed either)
    if is_link(&lm) && asked.leads_inside(&child).is_none() {
        return Err(FsError::outside());
    }
    remove_entry(&child, &lm, recursive)
}

/// A link is removed alone, never followed (§8: "removes the link alone and nothing behind it").
fn remove_entry(p: &Path, lm: &fs::Metadata, recursive: bool) -> FsResult<()> {
    disk(p);
    if is_link(lm) {
        return remove_link(p, lm);
    }
    if lm.is_dir() {
        if recursive {
            let rd = fs::read_dir(p).map_err(|e| map_io(Op::Remove, &e))?;
            for de in rd {
                let de = de.map_err(|e| map_io(Op::Remove, &e))?;
                let cm = fs::symlink_metadata(de.path()).map_err(|e| map_io(Op::Remove, &e))?;
                remove_entry(&de.path(), &cm, true)?;
            }
        }
        return fs::remove_dir(p).map_err(|e| map_io(Op::Remove, &e));
    }
    // Chrome 158 removes a read-only file (measured). On Windows its attribute is cleared first;
    // elsewhere the folder decides, and the file's mode is never touched (`set_readonly(false)`
    // there makes it writable by everyone)
    #[cfg(windows)]
    if lm.file_attributes() & FILE_ATTRIBUTE_READONLY != 0 {
        let mut perm = lm.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        let _ = fs::set_permissions(p, perm);
    }
    fs::remove_file(p).map_err(|e| map_io(Op::Remove, &e))
}

/// A link alone: on Windows a junction or a folder link as a folder, else as a file.
#[cfg(windows)]
fn remove_link(p: &Path, lm: &fs::Metadata) -> FsResult<()> {
    let r = if lm.is_dir() || lm.file_type().is_symlink_dir() { fs::remove_dir(p) } else { fs::remove_file(p) };
    r.or_else(|_| fs::remove_file(p)).or_else(|_| fs::remove_dir(p)).map_err(|e| map_io(Op::Remove, &e))
}

/// A link alone: off Windows `remove_file`, whatever it points at (it never enters a folder).
#[cfg(not(windows))]
fn remove_link(p: &Path, _lm: &fs::Metadata) -> FsResult<()> {
    fs::remove_file(p).map_err(|e| map_io(Op::Remove, &e))
}

/// Where a token's file or folder is on the disk.
fn place(fsx: &Fs, token: &str) -> FsResult<PathBuf> {
    Ok(fsx.asked(token)?.on_disk()?.0)
}

/// What `say` makes of two tokens' places on the disk, each looked up in its own folder's share. One after
/// the other, the first one's place in its share given back before the second asks for one: a drive that
/// never answers takes none of the other folder's.
async fn both<T: Send + 'static>(h: impl HasFs, a: String, b: String, say: fn(&Path, &Path) -> T) -> FsResult<T> {
    let first = h.clone();
    let a = apart_in(h.fs().share_of(&a), move || place(first.fs(), &a)).await?;
    apart_in(h.fs().share_of(&b), move || Ok(say(&a, &place(h.fs(), &b)?))).await
}

#[tauri::command]
pub async fn fs_resolve(webview: Webview, token: String, descendant: String) -> FsResult<Option<Vec<String>>> {
    atlas_only(&webview)?;
    both(webview, token, descendant, way).await
}

fn way(from: &Path, to: &Path) -> Option<Vec<String>> {
    within(from, to).then(|| to.components().skip(from.components().count()).map(|c| c.as_os_str().to_string_lossy().to_string()).collect())
}

#[tauri::command]
pub async fn fs_same(webview: Webview, token: String, other: String) -> FsResult<bool> {
    atlas_only(&webview)?;
    both(webview, token, other, crate::grants::same_path).await
}

// ---- the vault's handles ----

/// A stored handle, back. By what the vault holds of it, without its disk and so without a place in its
/// folder's share: the page loads every world's handle on its way to one, and one that waited would keep the
/// others shut. Only an entry stored before the vault held its kind asks the disk, once.
pub async fn from_vault(h: impl HasFs, vt: String) -> FsResult<Option<Desc>> {
    if let Some(d) = as_stored(&mut h.fs().store.lock().unwrap(), &vt, None)? {
        return Ok(Some(d));
    }
    apart_in(h.fs().share_of(&vt), move || as_on_disk(h.fs(), &vt)).await
}

fn as_on_disk(fsx: &Fs, vt: &str) -> FsResult<Option<Desc>> {
    let asked = fsx.asked_of_vault(vt).ok_or_else(FsError::unknown_token)?;
    let found = asked.on_disk().ok().and_then(|(p, _, _)| fs::metadata(disk(&p)).ok()).map(|m| GrantKind::of(&m));
    let mut store = fsx.store.lock().unwrap();
    if let Some(kind) = found {
        store.know_kind(vt, kind);
    }
    // a folder moved while the app was closed: the handle comes back as Chrome's would, and its first
    // operation answers NotFoundError (Atlas's own outcome)
    as_stored(&mut store, vt, found.or(Some(GrantKind::Directory)))
}

/// None: what it is is known neither to the vault nor to the caller. A token the vault does not hold is an
/// error here, `undefined` to Atlas (the adapter's rebuild catches it).
fn as_stored(store: &mut Store, vt: &str, kind: Option<GrantKind>) -> FsResult<Option<Desc>> {
    let entry = store.load(vt).ok_or_else(FsError::unknown_token)?;
    let Some(kind) = store.kind_of(&entry).or(kind) else { return Ok(None) };
    let name = match entry.rel.last() {
        Some(n) => n.clone(),
        None => store.grant(&entry.grant).map(|g| file_name_of(&g.path)).unwrap_or_default(),
    };
    Ok(Some(Desc { token: store.mint(Entry { kind: Some(kind), ..entry }), name, kind: kind.name() }))
}

// ---- staged writes ----

#[tauri::command]
pub async fn fs_write_open(webview: Webview, token: String, keep_existing: bool) -> FsResult<String> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of(&token);
    apart_in(share, move || write_open(&webview.state::<Fs>(), &token, keep_existing)).await
}

fn write_open(fsx: &Fs, token: &str, keep_existing: bool) -> FsResult<String> {
    let asked = fsx.asked(token)?;
    let dest = asked.on_disk()?.0;
    if asked.guard.guards_beside_exe(&dest) {
        return Err(FsError::beside_exe()); // nothing replaced beside the exe (P18)
    }
    let m = fs::metadata(disk(&dest)).map_err(|e| map_io(Op::Stage, &e))?;
    if m.is_dir() || !plain(&m) {
        return Err(FsError::type_mismatch());
    }
    if is_read_only(&dest, &m) {
        return Err(FsError::read_only());
    }
    let parent = dest.parent().ok_or_else(FsError::not_found)?;
    let staging = parent.join(format!(".{}.owstage-{}", file_name_of(&dest), random_hex(8)));
    let rec = fsx.journal.record(&staging).map_err(|e| map_io(Op::Stage, &e))?;
    let made = (|| -> FsResult<fs::File> {
        let mut f = open_staging(disk(&staging), &m).map_err(|e| map_io(Op::Stage, &e))?;
        if keep_existing {
            let mut src = fs::File::open(disk(&dest)).map_err(|e| map_io(Op::Stage, &e))?;
            std::io::copy(&mut src, &mut f).map_err(|e| map_io(Op::Stage, &e))?;
        }
        Ok(f)
    })();
    match made {
        Ok(f) => {
            let id = format!("w.{}", random_hex(12));
            let w = Writer { dest, staging, file: Some(f), rec };
            fsx.writers.lock().unwrap().insert(id.clone(), Open { grant: asked.entry.grant.clone(), write: Arc::new(Mutex::new(Some(w))) });
            Ok(id)
        }
        Err(e) => {
            fsx.journal.clear(&staging, &rec);
            Err(e)
        }
    }
}

fn header(req: &Request<'_>, name: &str) -> FsResult<String> {
    let v = req.headers().get(name).ok_or_else(|| FsError::new("TypeError", format!("missing {name}")))?;
    let raw = v.to_str().map_err(|_| FsError::new("TypeError", "bad header"))?;
    Ok(percent_encoding::percent_decode_str(raw).decode_utf8_lossy().to_string())
}

/// Raw body: the bytes; headers x-writer (the write's id) and x-position.
#[tauri::command]
pub async fn fs_write(webview: Webview, request: Request<'_>) -> FsResult<()> {
    atlas_only(&webview)?;
    let writer = header(&request, "x-writer")?;
    let position: u64 = header(&request, "x-position")?.parse().map_err(|_| FsError::new("TypeError", "position is not a number"))?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err(FsError::new("TypeError", "the body must be bytes")) };
    let bytes = bytes.clone();
    let share = webview.state::<Fs>().share_of_write(&writer);
    apart_in(share, move || write_at(&webview.state::<Fs>(), &writer, position, &bytes)).await
}

fn write_at(fsx: &Fs, writer: &str, position: u64, bytes: &[u8]) -> FsResult<()> {
    let w = fsx.writer(writer, false)?;
    let mut w = w.lock().unwrap();
    let w = w.as_mut().ok_or_else(closed)?;
    disk(&w.staging);
    let f = w.file.as_mut().ok_or_else(closed)?;
    f.seek(SeekFrom::Start(position)).map_err(|e| map_io(Op::Stage, &e))?;
    f.write_all(bytes).map_err(|e| map_io(Op::Stage, &e))
}

#[tauri::command]
pub async fn fs_truncate(webview: Webview, writer: String, size: u64) -> FsResult<()> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of_write(&writer);
    apart_in(share, move || truncate(&webview.state::<Fs>(), &writer, size)).await
}

fn truncate(fsx: &Fs, writer: &str, size: u64) -> FsResult<()> {
    let w = fsx.writer(writer, false)?;
    let mut w = w.lock().unwrap();
    let w = w.as_mut().ok_or_else(closed)?;
    disk(&w.staging);
    w.file.as_mut().ok_or_else(closed)?.set_len(size).map_err(|e| map_io(Op::Stage, &e))
}

#[tauri::command]
pub async fn fs_write_abort(webview: Webview, writer: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of_write(&writer);
    apart_in(share, move || write_abort(&webview.state::<Fs>(), &writer)).await
}

fn write_abort(fsx: &Fs, writer: &str) -> FsResult<()> {
    let w = fsx.writer(writer, true)?;
    let mut w = w.lock().unwrap().take().ok_or_else(closed)?;
    w.file.take();
    fsx.journal.clear(&w.staging, &w.rec);
    Ok(())
}

/// The commit: the staged bytes reach the disk, then replace the destination whole.
#[tauri::command]
pub async fn fs_write_close(webview: Webview, writer: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let share = webview.state::<Fs>().share_of_write(&writer);
    let app = webview.app_handle().clone();
    let written = apart_in(share, move || write_close(&webview.state::<Fs>(), &writer)).await?;
    crate::tools::atlas_wrote(&app, &written);
    Ok(())
}

/// Answers the file it wrote.
fn write_close(fsx: &Fs, writer: &str) -> FsResult<PathBuf> {
    let w = fsx.writer(writer, true)?;
    let mut w = w.lock().unwrap().take().ok_or_else(closed)?;
    let result = (|| -> FsResult<()> {
        let f = w.file.take().ok_or_else(closed)?;
        disk(&w.staging);
        f.sync_all().map_err(|e| map_io(Op::Commit, &e))?;
        drop(f);
        crate::winfs::replace(disk(&w.staging), &w.dest)
    })();
    if result.is_err() {
        fsx.journal.clear(&w.staging, &w.rec);
    } else {
        fsx.journal.settle(&w.rec);
    }
    result.map(|()| w.dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ow-fsops-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn several_files_are_read_in_one_call_each_with_its_own_answer() {
        let d = folder("many");
        let long = Duration::from_secs(20);
        let files: Vec<PathBuf> = (0..40).map(|i| { let p = d.join(format!("{i}.json")); fs::write(&p, format!("the {i}th").repeat(i)).unwrap(); p }).collect();
        let many = |asked: Vec<FsResult<PathBuf>>, most: u64, time: Duration, wait: Duration| read_many(asked.len(), move |i| asked[i].clone().map(|p| (p, None)).map_err(Row::Failed), most, time, wait);
        let all = |from: usize| files[from..].iter().cloned().map(Ok).collect::<Vec<_>>();
        let mut asked = all(0);
        asked.insert(3, Err(FsError::unknown_token()));
        asked.insert(9, Ok(d.join("gone.json")));
        asked.insert(12, Ok(d.clone()));
        let rows = many(asked, 1 << 20, long, long);
        assert_eq!(rows.len(), 43);
        let mut at = 0;
        for (i, r) in rows.iter().enumerate() {
            match (i, r) {
                (3 | 9, Row::Failed(e)) => assert_eq!(e.name, "NotFoundError"),
                (12, Row::Failed(e)) => assert_eq!(e.name, "TypeMismatchError"),
                (_, Row::Read(s, b)) => {
                    assert_eq!((s.name.as_str(), s.size, b.as_slice()), (format!("{at}.json").as_str(), b.len() as u64, format!("the {at}th").repeat(at).as_bytes()));
                    at += 1;
                }
                _ => panic!("row {i}"),
            }
        }
        assert_eq!(at, 40);
        let read = |rows: &[Row]| rows.iter().filter(|r| matches!(r, Row::Read(..))).count();
        // no more than fits: the rest is asked for again, and a first one larger than the whole is read
        let some = many(all(20), 600, long, long);
        assert!(read(&some) >= 1 && read(&some) < 20 && some.iter().all(|r| matches!(r, Row::Read(..) | Row::Later)));
        let first = many(all(20), 1, long, long);
        assert!(matches!(first[0], Row::Read(..)) && read(&first) == 1);
        // a large one that did not fit takes no room from the small ones behind it
        fs::write(d.join("large.bin"), vec![7u8; 5000]).unwrap();
        let mut asked = all(38);
        asked.insert(1, Ok(d.join("large.bin")));
        let past = many(asked, 1000, long, long);
        assert!(matches!((&past[0], &past[1], &past[2]), (Row::Read(..), Row::Later, Row::Read(..))));
        // past its time it takes no more, and never answers with nothing
        let late = many(all(0), 1 << 20, Duration::ZERO, long);
        assert!(matches!(late[0], Row::Read(..)) && read(&late) < 40);
        assert!(many(vec![], 1, long, long).is_empty());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_file_nobody_answers_for_is_left_alone_and_those_nobody_took_are_asked_for_again() {
        let d = folder("many-slow");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        let from = Instant::now();
        let rows = read_many(20, move |_| { std::thread::sleep(Duration::from_secs(4)); Ok((f.clone(), None)) }, 1 << 20, Duration::from_secs(9), Duration::from_secs(1));
        assert!(from.elapsed() < Duration::from_secs(3), "it waited for them");
        assert_eq!(rows.iter().map(|r| match r { Row::Slow => 's', Row::Later => 'l', _ => '?' }).collect::<String>(), "s".repeat(MANY_HANDS) + &"l".repeat(20 - MANY_HANDS));
        // a reading nobody waits for any more lets go of the file, and says nothing of it
        let mut body = b"kept".to_vec();
        assert_eq!(read_onto(&d.join("a.json"), &mut body, || true).err().map(|e| e.name), Some("AbortError"));
        assert_eq!(body, b"kept");
        std::thread::sleep(Duration::from_secs(4)); // the hands let go of the folder
        fs::remove_dir_all(&d).unwrap();
    }

    /// Two folders under grants, one of them on the drive that may stop answering.
    struct Two {
        d: PathBuf,
        dead: PathBuf,
        dt: String,
        lt: String,
        fsx: Arc<Fs>,
    }
    fn two(tag: &str) -> Two {
        let d = fs::canonicalize(folder(tag)).unwrap();
        let (dead, live) = (d.join("dead"), d.join("live"));
        for w in [&dead, &live] {
            fs::create_dir_all(w).unwrap();
            fs::write(w.join("a.json"), b"old").unwrap();
        }
        let mut store = Store::open(d.join("data"), Guard::default());
        let [dt, lt] = [&dead, &live].map(|w| store.add_grant(w.clone(), GrantKind::Directory, false).unwrap());
        Two { fsx: Arc::new(Fs::new(store, StagingJournal::new(&d.join("data")))), d, dead, dt, lt }
    }
    /// A folder of the tests' own, removed; a scanner may still have a file of it open.
    fn clean(d: &Path) {
        for n in 0.. {
            match fs::remove_dir_all(d) {
                Ok(()) => return,
                Err(e) if n > 50 => panic!("{e}"),
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
    }
    const LONG: Duration = Duration::from_secs(20);
    fn until(what: &str, is: impl Fn() -> bool) {
        let from = Instant::now();
        while !is() {
            assert!(from.elapsed() < LONG, "waited too long: {what}");
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    impl HasFs for Arc<Fs> {
        fn fs(&self) -> &Fs {
            self
        }
    }
    /// The handle, kept in the vault: `old`, as before the vault held what it is.
    fn stored(f: &Fs, token: &str, old: bool) -> String {
        let mut store = f.store.lock().unwrap();
        let vt = store.keep(token).unwrap();
        if old {
            store.forget_kind(&vt);
        }
        vt
    }

    /// The folder on a drive that never answers, every place of its share taken: its stored handles load all
    /// the same, and only one stored before its kind was kept waits, once.
    #[test]
    fn a_stored_handle_loads_while_its_drive_never_answers() {
        use crate::grants::dead_drive;
        let _mine = dead_drive::mine();
        let Two { d, dead, dt, lt, fsx } = two("vault");
        fs::create_dir_all(dead.join("sub")).unwrap();
        let sub = child(&fsx, &dt, "sub".into(), "directory", false).unwrap().token;
        let file = child(&fsx, &dt, "a.json".into(), "file", false).unwrap().token;
        let kept = [(&dt, false), (&dt, true), (&sub, false), (&file, false), (&lt, false)].map(|(t, old)| stored(&fsx, t, old));
        let (old, never) = (stored(&fsx, &file, true), stored(&fsx, &file, true));
        fsx.store.lock().unwrap().drop_token(&never).unwrap();
        // as after a restart
        let again = || Arc::new(Fs::new(Store::open(d.join("data"), Guard::default()), StagingJournal::new(&d.join("data"))));
        let fsx = again();

        dead_drive::set(Some(dead.clone()));
        let load = |fsx: &Arc<Fs>, vt: &str| {
            let (tx, rx) = std::sync::mpsc::channel();
            let (h, vt) = (fsx.clone(), vt.to_string());
            tauri::async_runtime::spawn(async move { tx.send(from_vault(h, vt).await.map(|d| d.map(|d| (d.name, d.kind)))) });
            rx
        };
        let held: Vec<_> = (0..SHARE).map(|_| fsx.share_of(&kept[0]).unwrap().try_acquire_owned().unwrap()).collect();
        let answers: Vec<_> = kept.iter().map(|vt| load(&fsx, vt).recv_timeout(LONG)).collect();
        let unknown = load(&fsx, &never).recv_timeout(LONG);
        drop(held);
        let waits = load(&fsx, &old);
        let early = waits.recv_timeout(Duration::from_millis(300));
        dead_drive::set(None);
        let late = waits.recv_timeout(LONG);
        let answers: Vec<_> = answers.into_iter().map(|a| a.expect("it waited for its drive").unwrap().unwrap()).collect();
        let want = [("dead", "directory"), ("dead", "directory"), ("sub", "directory"), ("a.json", "file"), ("live", "directory")];
        assert_eq!(answers, want.map(|(name, kind)| (name.to_string(), kind)));
        assert!(unknown.expect("a token nobody knows is refused at once").is_err());
        assert!(early.is_err(), "one with no kind asks its drive");
        assert_eq!(late.unwrap().unwrap(), Some(("a.json".into(), "file")));

        // the drive's answer is kept, over a restart too
        dead_drive::set(Some(dead.clone()));
        let next = load(&again(), &old).recv_timeout(LONG);
        dead_drive::set(None);
        assert_eq!(next.expect("asked again").unwrap(), Some(("a.json".into(), "file")));
        clean(&d);
    }

    /// Each command, stopped at each thing it asks of the disk in turn: whoever waits there holds neither the
    /// store nor the list of open writes, so every other folder's commands go on.
    #[test]
    fn a_command_waiting_for_its_disk_holds_nothing_another_folder_needs() {
        use crate::grants::dead_drive;
        let _mine = dead_drive::mine();
        let Two { d, dead, dt, fsx, .. } = two("held");
        type Prepare = Box<dyn Fn(&Fs) -> String>;
        type Act = fn(&Fs, &str, &str) -> bool;
        let file = |f: &Fs, t: &str| child(f, t, "a.json".into(), "file", true).unwrap().token;
        let of_file = || -> Prepare { let t = dt.clone(); Box::new(move |f| file(f, &t)) };
        let of_write = || -> Prepare { let t = dt.clone(); Box::new(move |f| write_open(f, &file(f, &t), true).unwrap()) };
        let plain = || -> Prepare { Box::new(|_| String::new()) };
        let commands: Vec<(&str, Prepare, Act)> = vec![
            ("list", of_file(), |f, t, _| list(f, t).is_ok()),
            ("child", of_file(), |f, t, _| child(f, t, "a.json".into(), "file", false).is_ok()),
            ("a new file", { let p = dead.join("new.json"); Box::new(move |_| { let _ = fs::remove_file(&p); String::new() }) }, |f, t, _| child(f, t, "new.json".into(), "file", true).is_ok()),
            ("a new folder", { let p = dead.join("new"); Box::new(move |_| { let _ = fs::remove_dir(&p); String::new() }) }, |f, t, _| child(f, t, "new".into(), "directory", true).is_ok()),
            ("stat", of_file(), |f, _, a| stat(f, a).is_ok()),
            ("read", of_file(), |f, _, a| f.asked(a).and_then(|x| read_onto(&x.on_disk()?.0, &mut vec![], || false)).is_ok()),
            ("remove", of_file(), |f, t, _| remove(f, t, "a.json", false).is_ok()),
            ("remove a folder", { let p = dead.join("sub"); Box::new(move |_| { fs::create_dir_all(p.join("in")).unwrap(); fs::write(p.join("in").join("x.json"), b"x").unwrap(); String::new() }) }, |f, t, _| remove(f, t, "sub", true).is_ok()),
            ("its place", of_file(), |f, _, a| place(f, a).is_ok()),
            ("open a write", of_file(), |f, _, a| write_open(f, a, true).is_ok()),
            ("write", of_write(), |f, _, w| write_at(f, w, 0, b"x").is_ok()),
            ("truncate", of_write(), |f, _, w| truncate(f, w, 1).is_ok()),
            ("close", of_write(), |f, _, w| write_close(f, w).is_ok()),
            ("abort", of_write(), |f, _, w| write_abort(f, w).is_ok()),
            ("load a handle stored before its kind was", { let t = dt.clone(); Box::new(move |f| stored(f, &file(f, &t), true)) }, |f, _, v| as_on_disk(f, v).is_ok()),
            ("keep in the vault", plain(), |f, t, _| f.store.lock().unwrap().keep(t).is_ok()),
        ];
        for (name, prepare, act) in commands {
            let mut stops = 0;
            loop {
                let arg = prepare(&fsx);
                dead_drive::set(Some(dead.clone()));
                let (f, t) = (fsx.clone(), dt.clone());
                let one = std::thread::spawn(move || {
                    dead_drive::answers(stops);
                    act(&f, &t, &arg)
                });
                until(name, || one.is_finished() || dead_drive::waiting() == 1);
                let stopped = dead_drive::waiting() == 1;
                if stopped {
                    assert!(fsx.store.try_lock().is_ok(), "{name}: waits for its disk (stop {stops}) with the store in its hand");
                    assert!(fsx.writers.try_lock().is_ok(), "{name}: waits for its disk (stop {stops}) with the open writes in its hand");
                    assert!(fsx.shares.try_lock().is_ok(), "{name}: waits for its disk (stop {stops}) with the shares in its hand");
                }
                dead_drive::set(None);
                assert!(one.join().unwrap(), "{name}: fails after stop {stops}");
                if !stopped {
                    break;
                }
                stops += 1;
            }
            assert_eq!(stops == 0, name == "keep in the vault", "{name}: stopped {stops} times");
        }
        fsx.abandon_all();
        clean(&d);
    }

    /// A save caught by a drive that never answers, a thousand more commands waiting there, and another folder used
    /// as usual, by the road the commands take.
    #[test]
    fn a_drive_that_never_answers_holds_up_no_other_folder() {
        use crate::grants::dead_drive;
        let _mine = dead_drive::mine();
        let Two { d, dead, dt, lt, fsx } = two("dead");
        let da = child(&fsx, &dt, "a.json".into(), "file", false).unwrap().token;
        let stuck = write_open(&fsx, &da, false).unwrap();
        dead_drive::set(Some(dead.clone()));
        let ask = |share: Option<Arc<Semaphore>>, f: Box<dyn FnOnce(&Fs) -> FsResult<()> + Send>| {
            let fsx = fsx.clone();
            tauri::async_runtime::spawn(apart_in(share, move || f(&fsx)))
        };
        let save = ask(fsx.share_of_write(&stuck), { let w = stuck.clone(); Box::new(move |f| write_at(f, &w, 0, b"x")) });
        until("the save", || dead_drive::waiting() == 1);
        let waiting: Vec<_> = (0..1000).map(|_| { let a = da.clone(); ask(fsx.share_of(&a), Box::new(move |f| stat(f, &a).map(|_| ()))) }).collect();
        until("the folder's share", || dead_drive::waiting() == SHARE);
        // files of it asked for together are left to calls of their own at once, not waited for
        let share = fsx.share_of(&da).unwrap();
        assert!(share.clone().try_acquire_owned().is_err());

        let (tx, done) = std::sync::mpsc::channel();
        let live = ask(fsx.share_of(&lt), Box::new(move |f| {
            let names: Vec<String> = list(f, &lt)?.into_iter().map(|e| e.name).collect();
            assert_eq!(names, ["a.json"]);
            let a = child(f, &lt, "a.json".into(), "file", false)?.token;
            assert_eq!(stat(f, &a)?.size, 3);
            assert_eq!(way(&place(f, &lt)?, &place(f, &a)?), Some(vec!["a.json".to_string()]));
            let w = write_open(f, &a, false)?;
            write_at(f, &w, 0, b"the new words")?;
            write_close(f, &w)?;
            assert_eq!(stat(f, &a)?.size, 13);
            remove(f, &lt, "a.json", false)?;
            assert!(list(f, &lt)?.is_empty());
            tx.send(()).unwrap();
            Ok(())
        }));
        let answered = done.recv_timeout(LONG);
        let still = dead_drive::waiting();
        // the app leaves without waiting for that drive; the save's record stays, for a later start
        let from = Instant::now();
        fsx.abandon_all();
        let left = from.elapsed();
        let records = fsx.journal.left().len();
        dead_drive::set(None);
        assert!(answered.is_ok(), "the other folder waited for the dead drive");
        tauri::async_runtime::block_on(async {
            live.await.unwrap().unwrap();
            let _ = save.await.unwrap(); // the save, abandoned, may be closed by then
            for w in waiting {
                w.await.unwrap().unwrap(); // the drive answers again: what waited is answered as usual
            }
        });
        assert_eq!((still, records), (SHARE, 1));
        assert!(left < ABANDON + Duration::from_secs(5), "leaving waited for the dead drive: {left:?}");
        until("the abandoned save", || fsx.journal.left().is_empty());
        clean(&d);
    }

    /// A folder compared with one on a silent drive, more times than its share has places: the waits are the
    /// silent folder's alone.
    #[test]
    fn a_compare_with_a_silent_folder_takes_no_place_of_the_other() {
        use crate::grants::{dead_drive, same_path};
        let _mine = dead_drive::mine();
        let Two { d, dead, dt, lt, fsx } = two("same");
        dead_drive::set(Some(dead.clone()));
        let go = |a: &String, b: &String| tauri::async_runtime::spawn(both(fsx.clone(), a.clone(), b.clone(), same_path));
        let compares: Vec<_> = (0..SHARE + 6).flat_map(|_| [go(&lt, &dt), go(&dt, &lt)]).collect();
        until("the silent folder's share", || dead_drive::waiting() >= SHARE);
        let live = fsx.share_of(&lt).unwrap();
        // a compare on its way holds one for a moment
        let from = Instant::now();
        while live.available_permits() < SHARE && from.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(1));
        }
        let free = live.available_permits();
        dead_drive::set(None);
        assert_eq!(free, SHARE, "places of the live folder held for the silent one");
        tauri::async_runtime::block_on(async {
            for c in compares {
                assert!(!c.await.unwrap().unwrap(), "the drive answers again, and so do they");
            }
            assert!(go(&lt, &lt).await.unwrap().unwrap());
            assert_eq!(go(&lt, &"ow1.nobody".to_string()).await.unwrap().unwrap_err().name, FsError::unknown_token().name);
        });
        clean(&d);
    }

    /// A token for a place in the grant, as one made before anything there changed.
    fn token_at(f: &Fs, grant: &str, path: &str) -> String {
        let e = f.asked(grant).unwrap().entry;
        let rel = e.rel.iter().cloned().chain(path.split('/').map(str::to_string)).collect();
        f.mint(&e.grant, vec![(rel, GrantKind::File)]).remove(0)
    }
    /// Every command that takes a token, tried on one, by its name: what each answers.
    #[cfg(windows)]
    fn commands_on(f: &Fs, t: &str) -> Vec<(&'static str, Result<(), &'static str>)> {
        let of = |r: FsResult<()>| r.map_err(|e| e.name);
        let many = |t: &str| {
            let asked = f.asked(t).unwrap();
            let row = read_many(1, move |_| Ok((asked.on_disk().map_err(Row::Failed)?.0, None)), 1 << 20, LONG, LONG).remove(0);
            match row { Row::Read(..) => Ok(()), Row::Failed(e) => Err(e.name), _ => Err("not read") }
        };
        vec![
            ("list", of(list(f, t).map(|_| ()))),
            ("child", of(child(f, t, "a.json".into(), "file", false).map(|_| ()))),
            ("a new file", of(child(f, t, "new.json".into(), "file", true).map(|_| ()))),
            ("a new folder", of(child(f, t, "new".into(), "directory", true).map(|_| ()))),
            ("remove", of(remove(f, t, "a.json", false))),
            ("stat", of(stat(f, t).map(|_| ()))),
            ("read", of(f.asked(t).and_then(|a| read_onto(&a.on_disk()?.0, &mut vec![], || false)).map(|_| ()))),
            ("read many", many(t)),
            ("open a write", of(write_open(f, t, true).and_then(|w| write_abort(f, &w)))),
            ("resolve, same", of(place(f, t).map(|_| ()))),
        ]
    }

    /// A folder somebody else made, a link to another computer in it, in every form there is and at every depth: each
    /// command refuses it, and nobody is asked. What hears is the system's own list of connections.
    #[cfg(windows)]
    #[test]
    fn a_link_to_another_computer_is_refused_by_every_command_and_nobody_is_asked() {
        use crate::folder_world::{answer, Place, World};
        use crate::links::tests::{Ear, FAR_LINKS};
        let mode = crate::links::tests::Mode::new(false);
        let ear = Ear::new();
        let refused = Err(FsError::outside().name);
        let forms = || FAR_LINKS.into_iter().chain([("one whose own list refuses the look", true, FAR_LINKS[1].2)]);
        // and on a Windows that can't be told to stop at links
        for (older, (form, connects, make)) in forms().map(|f| (false, f)).chain(forms().map(|f| (true, f))) {
            mode.be(older);
            for at in ["far", "elements", "elements/character", "elements/character/far.json", "media/m/far.png"] {
                let Two { d, lt, fsx, .. } = two("far");
                let world = d.join("live");
                let link = at.split('/').fold(world.clone(), |p, n| p.join(n));
                if !make(&link) {
                    clean(&d);
                    return;
                }
                let shut = form.starts_with("one whose");
                let icacls = |how: &[&str]| assert!(std::process::Command::new("icacls").arg(crate::shell::plain_path(&link.to_string_lossy())).args(how).arg("/L").output().unwrap().status.success());
                if shut {
                    icacls(&["/deny", "*S-1-1-0:(F)"]);
                }
                let what = format!("{form}, at {at}{}", if older { ", an older Windows" } else { "" });
                let hears = |by: &str| assert!(!ear.heard(), "{what}: {by} asked the other computer");
                hears("its making");
                let (over, name) = at.rsplit_once('/').map_or((lt.clone(), at), |(over, name)| (token_at(&fsx, &lt, over), name));

                // the entry, by the folder it lies in
                assert!(list(&fsx, &over).unwrap().iter().all(|e| e.name != name), "{what}: listed");
                hears("a listing");
                for (kind, create) in [("file", false), ("directory", false), ("file", true), ("directory", true)] {
                    assert_eq!(child(&fsx, &over, name.into(), kind, create).map(|c| c.name).map_err(|e| e.name), Err(FsError::outside().name), "{what}: child, {kind}, {create}");
                }
                hears("a child's look-up");
                assert_eq!(remove(&fsx, &over, name, true).map_err(|e| e.name), refused, "{what}: removed");
                hears("a remove");
                // tokens from before the link was there: of itself, and of a name under it
                for path in [at.to_string(), format!("{at}/a.json"), format!("{at}/deep/er/a.json")] {
                    for (command, said) in commands_on(&fsx, &token_at(&fsx, &lt, &path)) {
                        assert!(!connects || said == refused, "{what}: {command} of {path}: {said:?}");
                    }
                    hears(&format!("a command on {path}"));
                }
                // a tool in a tab, Show the file, and a save by the picker over its name
                fs::write(world.join("world.json"), "{}").unwrap();
                answer(&Place::At(World { world: "w".into(), name: "w".into(), folder: world.clone(), guard: Guard::default() }));
                hears("a tool's reading");
                for file in [link.clone(), link.join("a.json")] {
                    assert_eq!(crate::panel::file_of(&[&world], &file), None, "{what}");
                }
                hears("Show the file");
                assert!(!connects || crate::links::road(link.parent().unwrap(), &link).is_err(), "{what}");
                hears("a save over it");
                // a folder that holds it goes whole, the link alone with it
                if shut {
                    icacls(&["/remove:d", "*S-1-1-0"]);
                } else if at.contains('/') {
                    remove(&fsx, &lt, at.split('/').next().unwrap(), true).unwrap();
                    assert!(fs::symlink_metadata(&link).is_err(), "{what}");
                    hears("a remove of its folder");
                }
                clean(&d);
            }
        }
        ear.hears();
    }

    include!("links_shapes_tests.rs");

    #[cfg(windows)]
    #[test]
    fn a_road_that_two_readers_read_differently_reaches_nobody() {
        for older in [false, true] {
            let _mode = crate::links::tests::Mode::new(older);
            shapes_reach_nobody();
        }
    }

    /// A folder or a file that was granted, and has been replaced by a link since; and a staging file an earlier run
    /// left in such a folder.
    #[cfg(windows)]
    #[test]
    fn a_granted_place_that_became_a_link_is_not_asked_about() {
        use crate::links::tests::{symlinked, Ear, Mode, FAR};
        let mode = Mode::new(false);
        let ear = Ear::new();
        for older in [false, true] {
            mode.be(older);
            let Two { d, dead, lt, fsx, .. } = two("became");
            let live = d.join("live");
            let file = {
                let mut store = fsx.store.lock().unwrap();
                let saved = d.join("saved.owworld");
                fs::write(&saved, b"x").unwrap();
                store.add_grant(saved, GrantKind::File, false).unwrap()
            };
            let staging = live.join(".a.json.owstage-0123456789abcdef");
            fsx.journal.record(&staging).unwrap();
            fs::rename(&live, d.join("moved")).unwrap();
            fs::rename(d.join("saved.owworld"), d.join("moved.owworld")).unwrap();
            if !symlinked(&live, Path::new(FAR), true) || !symlinked(&d.join("saved.owworld"), Path::new(FAR), false) {
                return;
            }
            let of_file = [("stat", stat(&fsx, &file).map(|_| ())), ("open a write", write_open(&fsx, &file, true).map(|_| ())), ("read", place(&fsx, &file).map(|_| ()))].map(|(c, r)| (c, r.map_err(|e| e.name)));
            for (command, said) in commands_on(&fsx, &lt).into_iter().chain(commands_on(&fsx, &token_at(&fsx, &lt, "a.json"))).chain(of_file) {
                assert_eq!(said, Err(FsError::outside().name), "{command}, {older}");
                assert!(!ear.heard(), "{command}, {older}");
            }
            // Show the file, and the panel's look for the open world: the service names a folder as people do
            let named = |p: &Path| crate::shell::plain_path(&p.to_string_lossy());
            for live in [live.clone(), named(&live).into()] {
                assert_eq!(crate::panel::file_of(&[&live], &live.join("a.json")), None, "Show the file, {older}");
                assert!(!ear.heard(), "Show the file, {older}");
            }
            assert!(!crate::panel::same_folder(&named(&live), &named(&dead)) && !ear.heard(), "the look for the open world, {older}");
            assert_eq!((fsx.journal.sweep(&fsx.journal.left()), fsx.journal.left().len()), (0, 1), "the record stays");
            assert!(!ear.heard(), "the sweep, {older}");
            // its folder moved by its owner, and a link of theirs in its place: the file is found, and goes
            fs::remove_dir(&live).unwrap();
            crate::links::tests::link_folder(&live, &dead);
            fs::write(dead.join(staging.file_name().unwrap()), b"half").unwrap();
            assert_eq!((fsx.journal.sweep(&fsx.journal.left()), fsx.journal.left().len()), (1, 0));
            clean(&d);
        }
        ear.hears();
    }

    /// Every kind of link that stays in the world is followed as ever, and one that leads out of it refused.
    #[test]
    fn a_link_that_stays_in_the_world_is_followed() {
        use crate::links::tests::link_folder;
        type Make = fn(&Path, &Path) -> bool;
        let mut forms: Vec<(&str, Make)> = vec![("a folder's link that needs no right", |at, to| {
            link_folder(at, to);
            true
        })];
        #[cfg(windows)]
        {
            use crate::links::tests::{raw_link, symlinked};
            let symbolic: Vec<(&str, Make)> = vec![
                ("a symbolic link", |at, to| symlinked(at, Path::new(&crate::shell::plain_path(&to.to_string_lossy())), true)),
                ("a verbatim one", |at, to| symlinked(at, to, true)),
                ("one from its own place", |at, to| symlinked(at, &Path::new("..").join(to.file_name().unwrap()), true)),
                ("one from its drive's root", |at, to| symlinked(at, Path::new(&crate::shell::plain_path(&to.to_string_lossy())[2..]), true)),
                ("the same, raw", |at, to| raw_link(at, &crate::shell::plain_path(&to.to_string_lossy())[2..], false, true, true)),
                ("a link to a link", |at, to| symlinked(&at.with_file_name("hop"), to, true) && symlinked(at, Path::new("hop"), true)),
            ];
            forms.extend(symbolic);
        }
        for (form, make) in forms {
            let Two { d, lt, fsx, .. } = two("near");
            let world = d.join("live");
            for (folder, text) in [(world.join("store"), "inside"), (d.join("dead"), "out")] {
                fs::create_dir_all(&folder).unwrap();
                fs::write(folder.join("Ana.json"), text).unwrap();
            }
            fs::create_dir_all(world.join("elements")).unwrap();
            if !make(&world.join("elements").join("near"), &world.join("store")) {
                clean(&d);
                return;
            }
            let elements = child(&fsx, &lt, "elements".into(), "directory", false).unwrap().token;
            assert!(list(&fsx, &elements).unwrap().iter().any(|e| (e.name.as_str(), e.kind) == ("near", "directory")), "{form}");
            let near = child(&fsx, &elements, "near".into(), "directory", false).unwrap().token;
            assert_eq!(list(&fsx, &near).unwrap().into_iter().map(|e| e.name).collect::<Vec<_>>(), ["Ana.json"], "{form}");
            let ana = child(&fsx, &near, "Ana.json".into(), "file", false).unwrap();
            assert_eq!(stat(&fsx, &ana.token).unwrap().size, 6, "{form}");
            let w = write_open(&fsx, &ana.token, false).unwrap();
            write_at(&fsx, &w, 0, b"written").unwrap();
            write_close(&fsx, &w).unwrap();
            assert_eq!(fs::read(world.join("store").join("Ana.json")).unwrap(), b"written", "{form}");
            child(&fsx, &near, "new.json".into(), "file", true).unwrap();
            assert!(world.join("store").join("new.json").exists(), "{form}");
            assert_eq!(way(&place(&fsx, &lt).unwrap(), &place(&fsx, &ana.token).unwrap()), Some(vec!["store".into(), "Ana.json".into()]), "{form}");
            assert_eq!(crate::panel::file_of(&[&world], &world.join("elements").join("near").join("Ana.json")), Some(world.join("store").join("Ana.json")), "{form}");
            let named = PathBuf::from(crate::shell::plain_path(&world.to_string_lossy()));
            assert_eq!(crate::panel::file_of(&[&named], &named.join("elements").join("near").join("Ana.json")), Some(world.join("store").join("Ana.json")), "{form}, its folder named as people do");
            remove(&fsx, &elements, "near", true).unwrap();
            assert!(world.join("store").join("Ana.json").exists(), "{form}: the link alone");
            // the control: out of the world
            if !["one from its own place", "a link to a link"].contains(&form) && make(&world.join("elements").join("away"), &d.join("dead")) {
                assert_eq!(child(&fsx, &elements, "away".into(), "directory", false).map(|c| c.name).map_err(|e| e.name), Err(FsError::outside().name), "{form}");
                assert!(crate::panel::file_of(&[&world], &world.join("elements").join("away").join("Ana.json")).is_none(), "{form}");
            }
            clean(&d);
        }
    }

    /// A file in a folder that Explorer would read as another one is used as ever, and not shown there.
    #[cfg(windows)]
    #[test]
    fn a_file_that_explorer_would_look_for_elsewhere_is_not_shown() {
        let Two { d, lt, fsx, .. } = two("alike");
        let world = d.join("live");
        for of in ["store", "store."] {
            fs::create_dir_all(world.join(of)).unwrap();
            fs::write(world.join(of).join("a.json"), of).unwrap();
        }
        assert_eq!(stat(&fsx, &token_at(&fsx, &lt, "store./a.json")).unwrap().size, 6);
        let shown = ["store", "store."].map(|of| crate::panel::file_of(&[&world], &world.join(of).join("a.json")));
        assert_eq!(shown, [Some(world.join("store").join("a.json")), None]);
        clean(&d);
    }

    /// A world's folder used as Atlas uses it: listed, a file read, written, made and removed, and a name that is not there.
    fn used(world: &Path) {
        let data = folder("used");
        let mut store = Store::open(data.clone(), Guard::default());
        let t = store.add_grant(fs::canonicalize(world).unwrap(), GrantKind::Directory, false).unwrap();
        let f = Fs::new(store, StagingJournal::new(&data));
        let elements = child(&f, &t, "elements".into(), "directory", true).unwrap().token;
        let of = child(&f, &elements, "character".into(), "directory", true).unwrap().token;
        for (name, text) in [("a.json", b"first".as_slice()), ("a.json", b"and the second")] {
            let a = child(&f, &of, name.into(), "file", true).unwrap().token;
            let w = write_open(&f, &a, true).unwrap();
            truncate(&f, &w, 0).unwrap();
            write_at(&f, &w, 0, text).unwrap();
            write_close(&f, &w).unwrap();
            let mut bytes = vec![];
            read_onto(&f.asked(&a).unwrap().on_disk().unwrap().0, &mut bytes, || false).unwrap();
            assert_eq!(bytes, text);
            assert_eq!(way(&place(&f, &t).unwrap(), &place(&f, &a).unwrap()), Some(vec!["elements".into(), "character".into(), "a.json".into()]));
        }
        assert!(list(&f, &of).unwrap().iter().any(|e| e.name == "a.json"));
        // the disk's own spelling, for a name asked for in another case
        #[cfg(windows)]
        assert_eq!(child(&f, &of, "A.JSON".into(), "file", false).unwrap().name, "a.json");
        assert_eq!(child(&f, &of, "none.json".into(), "file", false).map(|c| c.name).map_err(|e| e.name), Err("NotFoundError"));
        for gone in ["elements/character/none.json", "elements/none/none.json"] {
            assert_eq!(stat(&f, &token_at(&f, &t, gone)).map(|_| ()).map_err(|e| e.name), Err("NotFoundError"), "{gone}");
        }
        remove(&f, &of, "a.json", false).unwrap();
        assert!(list(&f, &of).unwrap().iter().all(|e| e.name != "a.json"));
        clean(&data);
    }

    #[test]
    fn a_world_reached_by_a_link_or_lying_very_deep_is_used_as_ever() {
        let d = fs::canonicalize(folder("reached")).unwrap();
        let deep = (0..12).fold(d.join("deep"), |p, i| p.join(format!("a-rather-long-name-{i:02}")));
        fs::create_dir_all(&deep).unwrap();
        used(&deep);
        fs::create_dir_all(d.join("world")).unwrap();
        crate::links::tests::link_folder(&d.join("way"), &d);
        used(&d.join("way").join("world"));
        clean(&d);
    }

    /// The folders named in `OW_TEST_PLACES`, each on a disk or a road of its own (a stick's file system, a share, a
    /// mapped letter, one that stands for a folder, a cloud drive's folder), hold a world as any other does.
    #[cfg(windows)]
    #[test]
    #[ignore = "it needs such places"]
    fn a_world_on_any_kind_of_disk_is_used_as_ever() {
        for at in std::env::var("OW_TEST_PLACES").expect("the places").split(';') {
            let world = Path::new(at).join("world");
            fs::create_dir_all(world.join("elements").join("character")).unwrap();
            let on_disk = fs::canonicalize(world.join("elements").join("character")).unwrap();
            println!("{at}: {}", on_disk.display());
            assert!(crate::links::tests::is_opened_whole(&on_disk), "{at}: by the quick road");
            // and by the slow one: a disk that knows no links says so in words of its own, and that is no refusal
            let grant = fs::canonicalize(&world).unwrap();
            {
                let _mode = crate::links::tests::Mode::new(true);
                assert_eq!(links::road(&grant, &on_disk).ok(), Some(on_disk), "{at}: name by name");
            }
            used(&world);
            // links of the place's own, to `store` beside them: a share's junction, a link to a place on the same computer
            fs::create_dir_all(world.join("elements").join("store")).unwrap();
            fs::write(world.join("elements").join("store").join("kept.json"), b"kept").unwrap();
            let back = world.join("elements").join("store").join("back");
            if world.join("elements").join("near").exists() && fs::symlink_metadata(&back).is_err() {
                assert!(crate::links::tests::symlinked(&back, Path::new("kept.json"), false));
            }
            for near in ["near", "near-by-name"].map(|n| world.join("elements").join(n)).iter().filter(|p| fs::symlink_metadata(p).is_ok()) {
                let data = folder("used-near");
                let mut store = Store::open(data.clone(), Guard::default());
                let t = store.add_grant(fs::canonicalize(&world).unwrap(), GrantKind::Directory, false).unwrap();
                let f = Fs::new(store, StagingJournal::new(&data));
                let elements = child(&f, &t, "elements".into(), "directory", false).unwrap().token;
                let name = file_name_of(near);
                assert!(list(&f, &elements).unwrap().iter().any(|e| e.name == name && e.kind == "directory"), "{}", near.display());
                let near = child(&f, &elements, name, "directory", false).unwrap().token;
                let kept = child(&f, &near, "kept.json".into(), "file", false).unwrap().token;
                assert_eq!(stat(&f, &kept).unwrap().size, 4);
                println!("  through {:?}", place(&f, &kept).unwrap());
                // and a link that lies behind that one
                let back = child(&f, &near, "back".into(), "file", false).unwrap().token;
                assert_eq!(place(&f, &back).unwrap(), place(&f, &kept).unwrap());
                clean(&data);
            }
        }
    }

    /// A file whose own name is as long as names go: its staging file's is too long, so none is made, and no
    /// record of it stays.
    #[test]
    fn a_name_too_long_to_stage_leaves_no_record() {
        let Two { d, lt, fsx, .. } = two("long");
        let t = child(&fsx, &lt, format!("{}.json", "n".repeat(240)), "file", true).unwrap().token;
        assert!(write_open(&fsx, &t, false).is_err());
        assert_eq!(fsx.journal.left().len(), 0);
        // one that an earlier version left goes at a start
        let staging = d.join("live").join(format!(".{}.json.owstage-0123456789abcdef", "n".repeat(240)));
        fsx.journal.record(&staging).unwrap();
        fsx.journal.sweep(&fsx.journal.left());
        assert_eq!(fsx.journal.left().len(), 0);
        clean(&d);
    }

    #[test]
    fn a_file_whose_folder_has_no_place_left_is_left_to_a_call_of_its_own() {
        let d = folder("many-share");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        let share = Arc::new(Semaphore::new(1));
        let taken = share.clone().try_acquire_owned().unwrap();
        let find = move |i: usize| {
            if i % 2 == 0 {
                return Ok((f.clone(), None));
            }
            share.clone().try_acquire_owned().map(|p| (f.clone(), Some(p))).map_err(|_| Row::Slow)
        };
        let from = Instant::now();
        let rows = read_many(6, find, 1 << 20, LONG, LONG);
        assert!(from.elapsed() < LONG, "it waited for a place");
        assert_eq!(rows.iter().map(|r| match r { Row::Slow => 's', Row::Read(..) => 'r', _ => '?' }).collect::<String>(), "rsrsrs");
        drop(taken);
        clean(&d);
    }

    /// Every command of this file does its work through `apart_in` (`fs_read_many`, which takes its places file by
    /// file, through `apart`; the two that ask about two folders, through `both`): a wait for a disk on one of the runtime's few workers stops all of them.
    #[test]
    fn every_command_works_on_a_thread_apart() {
        let source = include_str!("fsops.rs").replace("\r\n", "\n");
        let source = source.split("\n#[cfg(test)]\nmod tests").next().unwrap();
        let commands: Vec<&str> = source.split("\n#[tauri::command").skip(1).map(|c| c.split("\n}\n").next().unwrap()).collect();
        assert_eq!(commands.len(), 13);
        for c in commands {
            let road = match c {
                c if c.contains("fn fs_read_many") => "    apart(move",
                c if c.contains("fn fs_same") || c.contains("fn fs_resolve") => "    both(webview, ",
                _ => "apart_in(share, move",
            };
            assert!(c.contains("pub async fn ") && c.contains(road), "{c}");
            assert!(!c.split(road).next().unwrap().contains("on_disk"), "{c}");
        }
    }

    #[test]
    fn a_read_only_file_reads_as_read_only() {
        let d = folder("ro");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        assert!(!is_read_only(&f, &fs::metadata(&f).unwrap()));
        let mut p = fs::metadata(&f).unwrap().permissions();
        p.set_readonly(true);
        fs::set_permissions(&f, p).unwrap();
        // Windows: the attribute; elsewhere: the kernel refuses this user the write (the superuser excepted)
        #[cfg(not(windows))]
        let expect = unsafe { libc::geteuid() } != 0;
        #[cfg(windows)]
        let expect = true;
        assert_eq!(is_read_only(&f, &fs::metadata(&f).unwrap()), expect);
        // removed all the same, as Chrome removes it
        let lm = fs::symlink_metadata(&f).unwrap();
        remove_entry(&f, &lm, false).unwrap();
        assert!(!f.exists());
        fs::remove_dir_all(&d).unwrap();
    }

    /// The folder refuses writes: on Windows by its access list (read and run only, as Program
    /// Files is to a standard user), elsewhere by its mode (r-x).
    fn refuse_writes(d: &Path, on: bool) {
        #[cfg(windows)]
        {
            let user = std::env::var("USERNAME").unwrap();
            let run = |args: &[&str]| assert!(std::process::Command::new("icacls").arg(d).args(args).output().unwrap().status.success(), "icacls {args:?}");
            if on {
                run(&["/inheritance:r", "/grant:r", &format!("{user}:(OI)(CI)RX")]);
            } else {
                run(&["/grant:r", &format!("{user}:(OI)(CI)F")]);
                run(&["/inheritance:e"]);
                run(&["/reset", "/T"]);
            }
        }
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(d, fs::Permissions::from_mode(if on { 0o555 } else { 0o755 })).unwrap();
        }
    }

    /// Measured on each system: in a folder that refuses writes, a new file, a new folder and a
    /// remove each answer the shell's refusal, never a busy name, so Atlas says the folder's own
    /// permissions at once (problem.folderNoSave) and never waits on it. Chrome names the same
    /// refusals otherwise (src/store/fs-utils.ts, `createdOnDisk`).
    #[test]
    fn a_folder_that_refuses_writes_answers_the_refusal_never_a_busy_name() {
        let d = folder("refusing");
        let kept = d.join("kept.json");
        fs::write(&kept, b"x").unwrap();
        // the folder is made writable again however this block ends, a panic included
        struct Restore<'a>(&'a Path);
        impl Drop for Restore<'_> {
            fn drop(&mut self) {
                refuse_writes(self.0, false);
            }
        }
        let (refused, new_file, new_dir, removed) = {
            refuse_writes(&d, true);
            let _restore = Restore(&d);
            // whether this account is refused at all: an administrator's token on a CI runner, or the
            // superuser, writes through the folder's rights, and then there is nothing to measure
            let refused = fs::write(d.join("probe.txt"), b"").is_err();
            let new_file = fs::OpenOptions::new().write(true).create_new(true).open(d.join("new.json")).map(|_| ()).map_err(|e| map_io(Op::Create, &e));
            let new_dir = fs::create_dir(d.join("newdir")).map_err(|e| map_io(Op::Create, &e));
            let removed = remove_entry(&kept, &fs::symlink_metadata(&kept).unwrap(), false);
            (refused, new_file, new_dir, removed)
        };
        if !refused {
            eprintln!("this account writes through the folder's rights: the refusal is not measured here");
        } else {
            for (what, r) in [("a new file", new_file), ("a new folder", new_dir), ("a remove", removed)] {
                assert_eq!(r.map_err(|e| e.name), Err("NotAllowedError"), "{what}");
            }
            assert!(kept.exists());
        }
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_link_is_read_and_removed_as_a_link_never_followed() {
        let d = folder("link");
        let target = d.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep.json"), b"keep").unwrap();
        let link = d.join("link");
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&target).output().unwrap();
            assert!(made.status.success(), "{made:?}");
        }
        #[cfg(not(windows))]
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let lm = fs::symlink_metadata(&link).unwrap();
        assert!(is_link(&lm));
        assert!(listable(&lm));
        assert!(!is_link(&fs::symlink_metadata(&target).unwrap()));
        remove_entry(&link, &lm, true).unwrap();
        assert!(fs::symlink_metadata(&link).is_err(), "the link is gone");
        assert_eq!(fs::read(target.join("keep.json")).unwrap(), b"keep", "nothing behind it");
        fs::remove_dir_all(&d).unwrap();
    }

    /// The commit on every system (`winfs::replace`): the staged bytes replace the destination
    /// whole, and the staged file is gone; a destination not yet there is made.
    #[test]
    fn the_commit_replaces_the_file_whole() {
        let d = folder("commit");
        let (dest, staging) = (d.join("a.json"), d.join(".a.json.owstage-0123456789abcdef"));
        fs::write(&dest, b"old and longer").unwrap();
        fs::write(&staging, b"new").unwrap();
        crate::winfs::replace(&staging, &dest).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"new");
        assert!(!staging.exists());
        let (fresh, staging) = (d.join("b.json"), d.join(".b.json.owstage-0123456789abcdef"));
        fs::write(&staging, b"first").unwrap();
        crate::winfs::replace(&staging, &fresh).unwrap();
        assert_eq!(fs::read(&fresh).unwrap(), b"first");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn files_and_folders_are_listed_and_plain() {
        let d = folder("plain");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        for p in [&d, &f] {
            let m = fs::symlink_metadata(p).unwrap();
            assert!(listable(&m) && plain(&m), "{p:?}");
        }
        fs::remove_dir_all(&d).unwrap();
    }

    /// Off Windows a FIFO is neither listed nor read: opening one waits for a writer forever.
    #[cfg(not(windows))]
    #[test]
    fn a_fifo_is_skipped() {
        use std::os::unix::ffi::OsStrExt;
        let d = folder("fifo");
        let p = d.join("pipe");
        let c = std::ffi::CString::new(p.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0);
        let lm = fs::symlink_metadata(&p).unwrap();
        assert!(!listable(&lm));
        assert!(!plain(&fs::metadata(&p).unwrap()));
        // a link to it is listable as a link, and what it leads to is not plain
        let link = d.join("to-pipe");
        std::os::unix::fs::symlink(&p, &link).unwrap();
        assert!(listable(&fs::symlink_metadata(&link).unwrap()));
        assert!(!plain(&fs::metadata(&link).unwrap()));
        fs::remove_dir_all(&d).unwrap();
    }

    /// Off Windows read-only is the kernel's verdict for this user: the mode alone (the owner's bit,
    /// whatever the group's and everyone's say), as `faccessat` reads it.
    #[cfg(not(windows))]
    #[test]
    fn read_only_by_the_mode_alone_off_windows() {
        use std::os::unix::fs::PermissionsExt;
        if unsafe { libc::geteuid() } == 0 {
            return; // the superuser is refused nothing by a mode
        }
        let d = folder("mode-ro");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        for (mode, ro) in [(0o644, false), (0o600, false), (0o200, false), (0o444, true), (0o466, true), (0o077, true)] {
            fs::set_permissions(&f, fs::Permissions::from_mode(mode)).unwrap();
            assert_eq!(is_read_only(&f, &fs::metadata(&f).unwrap()), ro, "mode {mode:o}");
        }
        fs::set_permissions(&f, fs::Permissions::from_mode(0o644)).unwrap();
        fs::remove_dir_all(&d).unwrap();
    }

    /// macOS: a file the Finder locked (`chflags uchg`) or made append-only (`uappnd`) keeps a mode
    /// that says writable, and is still refused when the write opens, as Windows refuses its
    /// read-only file; what `faccessat` alone says of it is printed.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_locked_file_reads_as_read_only_on_macos() {
        let d = folder("uchg");
        let f = d.join("locked.json");
        fs::write(&f, b"x").unwrap();
        assert!(!is_read_only(&f, &fs::metadata(&f).unwrap()));
        for flag in ["uchg", "uappnd"] {
            let set = std::process::Command::new("chflags").arg(flag).arg(&f).status().unwrap();
            assert!(set.success(), "chflags {flag}");
            let m = fs::metadata(&f).unwrap();
            eprintln!("{flag}: st_flags {:#x}, faccessat lets write: {}", std::os::macos::fs::MetadataExt::st_flags(&m), kernel_lets_write(&f));
            let ro = is_read_only(&f, &m);
            let unset = std::process::Command::new("chflags").arg(format!("no{flag}")).arg(&f).status().unwrap();
            assert!(unset.success(), "chflags no{flag}");
            assert!(ro, "a file with {flag} is read-only");
        }
        assert!(!is_read_only(&f, &fs::metadata(&f).unwrap()), "unlocked again");
        fs::remove_dir_all(&d).unwrap();
    }

    /// Off Windows the staged file is made with the destination's mode, so a file only its owner may
    /// read is never readable by others while its write is open (the umask can only narrow it).
    #[cfg(not(windows))]
    #[test]
    fn the_staged_file_is_made_with_the_destinations_mode() {
        use std::os::unix::fs::PermissionsExt;
        let d = folder("stage-mode");
        let dest = d.join("a.json");
        fs::write(&dest, b"old").unwrap();
        for mode in [0o600, 0o640, 0o644] {
            fs::set_permissions(&dest, fs::Permissions::from_mode(mode)).unwrap();
            let staging = d.join(format!(".a.json.owstage-{mode:o}"));
            let f = open_staging(&staging, &fs::metadata(&dest).unwrap()).unwrap();
            // read while the write is open: never wider than the destination's
            let have = fs::metadata(&staging).unwrap().permissions().mode() & 0o777;
            assert_eq!(have & !mode, 0, "staged {have:o} beside {mode:o}");
            if mode == 0o600 {
                assert_eq!(have, 0o600);
            }
            drop(f);
            fs::remove_file(&staging).unwrap();
        }
        // made new only: an existing name is never opened through
        fs::write(d.join("taken"), b"x").unwrap();
        assert!(open_staging(&d.join("taken"), &fs::metadata(&dest).unwrap()).is_err());
        fs::remove_dir_all(&d).unwrap();
    }
}
