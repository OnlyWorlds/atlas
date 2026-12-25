//! Grants, tokens and the vault (§2b "Grants", §8 "Tokens").
//!
//! A grant is a folder, or a file to save, that the system dialog returned (or
//! the test build's one test grant). A token names a grant and a path under it,
//! as the disk spells each name. Tokens are minted only from a handle the
//! adapter already holds plus one checked child name: never from a path the
//! page spells. Every operation resolves its path through the disk
//! (reparse points included, but none that leads to another computer: `links`)
//! and refuses what is not inside its grant. The vault is the set of tokens Atlas stored (S1): they and the grants
//! they name reach the data folder before `storeHandle` resolves.

use crate::errors::{is_away, map_io, FsError, FsResult, Op};
use crate::links::{self, Stopped};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum GrantKind {
    Directory,
    File,
}

impl GrantKind {
    pub fn of(m: &fs::Metadata) -> GrantKind {
        if m.is_dir() { GrantKind::Directory } else { GrantKind::File }
    }
    /// As the page names it.
    pub fn name(self) -> &'static str {
        match self {
            GrantKind::Directory => "directory",
            GrantKind::File => "file",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Grant {
    pub id: String,
    /// The disk's own spelling of the folder or file, as canonicalize returns it (verbatim `\\?\`).
    pub path: PathBuf,
    pub kind: GrantKind,
    #[serde(default)]
    pub test: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct Entry {
    pub grant: String,
    /// Names under the grant, as the disk spells them.
    pub rel: Vec<String>,
    /// What the disk said it is when its token was made: a stored handle comes back by this, its drive
    /// not asked. None in an entry stored before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<GrantKind>,
}

#[derive(Default, Serialize, Deserialize)]
struct Persisted {
    version: u32,
    grants: Vec<Grant>,
    vault: HashMap<String, Entry>,
}

/// The owner's ruling on MUST-1 (2026-11-28): the folder picker, the save
/// picker and the test grant refuse a folder that is, contains, or sits inside
/// the app's data folder or its install folder, and also the person's home
/// folder and a drive's root (as Chrome refuses them), besides the tops of
/// Desktop, Documents and Downloads; every command refuses a path that
/// resolves inside the data or install folder, whatever grant it came through;
/// and at start a stored grant these refusals would refuse is dropped.
/// The service's three files, placed beside the app's exe by its builds (job 2, §8.1).
pub const SERVICE_FILES: [&str; 3] = ["onlyworlds-service.exe", "node.exe", "onlyworlds-service.mjs"];

#[derive(Clone, Default)]
pub struct Guard {
    /// The app's own folders: never under a grant, never reached.
    pub app: Vec<PathBuf>,
    /// Refused as a pick when picked exactly (home, the tops of Desktop, Documents, Downloads).
    pub exact: Vec<PathBuf>,
    /// P18: an exe run from anywhere but the installer's folder: its folder and its own file name
    /// (lower case on Windows). That folder stays grantable; beside the exe nothing can be planted.
    /// On Linux an AppImage's folder and its file's name.
    pub beside_exe: Option<(PathBuf, String)>,
}

/// A drive's root or a share's root: a prefix and a root directory, nothing under them.
pub fn is_root(p: &Path) -> bool {
    p.components().all(|c| matches!(c, Component::Prefix(_) | Component::RootDir))
}

impl Guard {
    /// A path inside one of the app's own folders (or one of them).
    pub fn touches_app(&self, p: &Path) -> bool {
        self.app.iter().any(|a| within(a, p))
    }
    /// A path that holds one of the app's own folders (or is one).
    pub fn holds_app(&self, p: &Path) -> bool {
        self.app.iter().any(|a| within(p, a))
    }
    /// A folder no pick may grant.
    pub fn refuses_folder(&self, p: &Path) -> bool {
        is_root(p) || self.exact.iter().any(|e| same_path(e, p)) || self.touches_app(p) || self.holds_app(p)
    }
    /// A file no save may grant.
    pub fn refuses_file(&self, p: &Path) -> bool {
        self.touches_app(p) || self.guards_beside_exe(p)
    }
    /// P18: in the folder the exe runs from, an `.exe`, a `.dll`, the exe's own file or one of the
    /// service's three files beside it (job 2, §8.1), which the page may never write, replace or
    /// remove (nothing planted beside the exe; gate 1, A-S2: the service runs its script).
    pub fn guards_beside_exe(&self, p: &Path) -> bool {
        let Some((dir, exe)) = &self.beside_exe else { return false };
        let Some(parent) = p.parent() else { return false };
        if !same_path(dir, parent) {
            return false;
        }
        let raw = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let n = raw.to_lowercase();
        // the app's own file by its name folded on every system: the guard may hold the name
        // lower-cased, and a case-folding mount off Windows reaches the file by either spelling
        let own = n == exe.to_lowercase();
        own || n.ends_with(".exe") || n.ends_with(".dll") || SERVICE_FILES.contains(&n.as_str())
    }
    /// P18: a path that holds the exe's folder (or is it): never removed whole.
    pub fn holds_exe(&self, p: &Path) -> bool {
        self.beside_exe.as_ref().is_some_and(|(dir, _)| within(p, dir))
    }
}

pub struct Store {
    guard: Guard,
    data_dir: PathBuf,
    grants: Vec<Grant>,
    live: HashMap<String, Entry>,
    by_entry: HashMap<Entry, String>,
    vault: HashMap<String, Entry>,
}

pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).expect("the system's random source");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Components compared as the disk resolves them: without regard to case on Windows, exactly on
/// Linux, and on macOS, where two spellings differ only in case, by asking the disk whether they
/// name one thing (`same_but_case`).
pub fn within(root: &Path, p: &Path) -> bool {
    let r: Vec<Component> = root.components().collect();
    let q: Vec<Component> = p.components().collect();
    if q.len() < r.len() {
        return false;
    }
    // folded first: what differs there differs on every volume
    if !r.iter().zip(q.iter()).all(|(a, b)| norm_component(*a, true) == norm_component(*b, true)) {
        return false;
    }
    if r.iter().zip(q.iter()).all(|(a, b)| norm_component(*a, false) == norm_component(*b, false)) {
        return true;
    }
    // the same but for case: one place only where the disk says so (always on Windows)
    case_only_same(root, &q[..r.len()].iter().collect::<PathBuf>())
}

/// `root` and `prefix` differ only in case: whether they are one place.
#[cfg(windows)]
fn case_only_same(_root: &Path, _prefix: &Path) -> bool {
    true
}

/// macOS: asked of the disk (`same_but_case`), never of the root's volume alone: a volume that folds
/// case can be mounted under one that does not (gate 2a, S1).
#[cfg(target_os = "macos")]
fn case_only_same(root: &Path, prefix: &Path) -> bool {
    same_but_case(root, prefix, &lstat_identity, &|p| volume_folds(p) == Some(true))
}

/// Linux and the other Unix systems: never (exact names are the strict side; a case-insensitive
/// mount there is rare, and is taken as the exact names it reports).
#[cfg(all(not(windows), not(target_os = "macos")))]
fn case_only_same(_root: &Path, _prefix: &Path) -> bool {
    false
}

/// What the disk says of one path, read without following a link at its end.
#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Debug, PartialEq)]
enum Identity {
    /// It exists: its volume and file numbers (`dev`, `ino`).
    Is(u64, u64),
    /// Nothing is there (`ENOENT`, `ENOTDIR`).
    Missing,
    /// The disk would not say (any other error).
    Unknown,
}

#[cfg(any(target_os = "macos", all(test, not(windows))))]
fn lstat_identity(p: &Path) -> Identity {
    use std::os::unix::fs::MetadataExt;
    match fs::symlink_metadata(p) {
        Ok(m) => Identity::Is(m.dev(), m.ino()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound || e.raw_os_error() == Some(libc::ENOTDIR) => Identity::Missing,
        Err(_) => Identity::Unknown,
    }
}

/// Whether two paths that differ only in case name one place, by the disk's own answer:
/// - both exist: one place only when they are one file (`dev` and `ino` alike);
/// - neither exists: one place when their parents are, and either the names are equal or the
///   parent's volume folds case (`folds`, asked of the nearest folder that exists);
/// - one exists and the other not, or the disk would not say: two places (exact is the strict side).
#[cfg(any(target_os = "macos", test))]
fn same_but_case(a: &Path, b: &Path, id: &dyn Fn(&Path) -> Identity, folds: &dyn Fn(&Path) -> bool) -> bool {
    if a.as_os_str() == b.as_os_str() {
        return true;
    }
    match (id(a), id(b)) {
        (Identity::Is(da, ia), Identity::Is(db, ib)) => (da, ia) == (db, ib),
        (Identity::Missing, Identity::Missing) => match (a.parent(), b.parent(), a.file_name(), b.file_name()) {
            (Some(pa), Some(pb), Some(na), Some(nb)) => same_but_case(pa, pb, id, folds) && (na == nb || folds(pa)),
            _ => false,
        },
        _ => false,
    }
}

fn norm_component(c: Component, fold: bool) -> String {
    let s = match c {
        Component::Prefix(p) => {
            // \\?\C: and C: are one disk
            let s = p.as_os_str().to_string_lossy().to_string();
            s.trim_start_matches(r"\\?\").trim_start_matches(r"UNC\").to_string()
        }
        other => other.as_os_str().to_string_lossy().to_string(),
    };
    if fold { s.to_lowercase() } else { s }
}

/// Whether the volume holding `p` takes two spellings that differ only in case as one name.
/// Windows: always (as the shell always took it).
#[cfg(all(test, windows))]
fn folds_case(_p: &Path) -> bool {
    true
}

/// macOS: the volume is asked (`pathconf`, `_PC_CASE_SENSITIVE`) at `p`, or, only where `p` is not
/// there, at the nearest folder above it that is; a volume that cannot say is taken as exact.
#[cfg(all(test, target_os = "macos"))]
fn folds_case(p: &Path) -> bool {
    volume_folds(p) == Some(true)
}

/// The volume's answer at `p`: climbing to a parent only on "not found" (`ENOENT`, `ENOTDIR`);
/// None where the disk would not say.
#[cfg(target_os = "macos")]
fn volume_folds(p: &Path) -> Option<bool> {
    use std::os::unix::ffi::OsStrExt;
    let mut at = Some(p);
    while let Some(q) = at {
        let c = std::ffi::CString::new(q.as_os_str().as_bytes()).ok()?;
        // SAFETY: a NUL-terminated path; pathconf only reads it. errno is cleared first: a -1 that
        // leaves it clear is "no answer", never a stale "not found".
        let r = unsafe {
            *libc::__error() = 0;
            libc::pathconf(c.as_ptr(), libc::_PC_CASE_SENSITIVE)
        };
        if r >= 0 {
            return Some(r == 0);
        }
        match std::io::Error::last_os_error().raw_os_error() {
            Some(libc::ENOENT) | Some(libc::ENOTDIR) => at = q.parent(),
            _ => return None,
        }
    }
    None
}

/// Linux and the other Unix systems: never (a case-insensitive mount there is rare, and is taken
/// as the exact names it reports).
#[cfg(all(test, not(windows), not(target_os = "macos")))]
fn folds_case(_p: &Path) -> bool {
    false
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    within(a, b) && within(b, a)
}

/// A path about to be asked of the disk: every look, read and write in a grant's folder passes its path
/// here first. It is the path and nothing more; in the tests a drive may be one that never answers.
pub fn disk(p: &Path) -> &Path {
    #[cfg(test)]
    dead_drive::wait(p);
    p
}

/// A grant's folder is not where it stood: is that its drive? Windows answers "path not found" for a drive
/// letter nobody has as for a folder that was deleted, so what the folder stood in is asked, up to its root.
/// Where it cannot be told, no: the folder is then not found, and the page says that it may be either.
fn drive_away(grant: &Path) -> bool {
    for p in grant.ancestors() {
        match links::road(p, p) {
            Ok(there) => return p != grant && fs::metadata(disk(&there)).is_ok_and(|m| nothing_mounted(grant, p, &m)),
            Err(Stopped::Unread(e)) => return is_away(&e),
            Err(Stopped::Elsewhere) => return false,
            // its name is there and leads nowhere: a drive mounted in a folder, or a link to one. On Windows the road
            // that was walked says so; off it none is walked, and the name itself is looked at
            Err(Stopped::Missing { road, .. }) if road != p || (cfg!(not(windows)) && fs::symlink_metadata(disk(p)).is_ok()) => return true,
            Err(Stopped::Missing { .. }) => {}
        }
    }
    true // not even its root is there
}

/// `stands` is the deepest of the grant's folders that is there. On Windows a drive's root goes with its drive.
#[cfg(windows)]
fn nothing_mounted(_grant: &Path, _stands: &Path, _m: &fs::Metadata) -> bool {
    false
}
/// Elsewhere the root is always there, and an unplugged disk leaves its mount point empty, or none. The places
/// where the systems mount a person's drives are known: under one, with nothing mounted down to `stands`, the
/// drive is away. A mount point anywhere else cannot be told from a plain folder.
#[cfg(not(windows))]
fn nothing_mounted(grant: &Path, stands: &Path, m: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Some(place) = mount_place(grant) else { return false };
    !stands.starts_with(&place) || fs::metadata(disk(&place)).is_ok_and(|p| p.dev() == m.dev())
}
#[cfg(not(windows))]
fn mount_place(p: &Path) -> Option<PathBuf> {
    // the file manager's network folders: /run/user/<id>/gvfs
    let user: PathBuf = p.components().take(5).collect();
    if user.starts_with("/run/user") && user.ends_with("gvfs") {
        return Some(user);
    }
    ["/Volumes", "/media", "/run/media", "/mnt", "/net"].iter().map(PathBuf::from).find(|place| p != place && p.starts_with(place))
}

/// The tests' drive that does not answer: whoever asks it for something under the folder named here waits
/// until it is taken back. A thread may say how many answers it still gets first (`answers`).
#[cfg(test)]
pub mod dead_drive {
    use std::cell::Cell;
    use std::path::{Path, PathBuf};
    use std::sync::{Condvar, Mutex, MutexGuard};

    #[derive(Default)]
    struct Dead {
        folder: Option<PathBuf>,
        waiting: usize,
    }
    static DEAD: (Mutex<Dead>, Condvar) = (Mutex::new(Dead { folder: None, waiting: 0 }), Condvar::new());
    /// One test at a time has the drive.
    static MINE: Mutex<()> = Mutex::new(());
    thread_local!(static ANSWERS: Cell<usize> = const { Cell::new(0) });

    pub fn mine() -> MutexGuard<'static, ()> {
        MINE.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn set(folder: Option<PathBuf>) {
        DEAD.0.lock().unwrap().folder = folder;
        DEAD.1.notify_all();
    }
    /// How many answers this thread still gets.
    pub fn answers(n: usize) {
        ANSWERS.set(n);
    }
    /// How many wait for it now.
    pub fn waiting() -> usize {
        DEAD.0.lock().unwrap().waiting
    }
    pub fn wait(p: &Path) {
        let mut dead = DEAD.0.lock().unwrap();
        if !dead.folder.as_ref().is_some_and(|d| p.starts_with(d)) {
            return;
        }
        if ANSWERS.get() > 0 {
            ANSWERS.set(ANSWERS.get() - 1);
            return;
        }
        dead.waiting += 1;
        while dead.folder.as_ref().is_some_and(|d| p.starts_with(d)) {
            dead = DEAD.1.wait(dead).unwrap();
        }
        dead.waiting -= 1;
    }
}

/// An entry whose place on the disk is not looked up yet.
#[derive(Clone)]
pub struct Unresolved {
    grant: PathBuf,
    kind: GrantKind,
    rel: Vec<String>,
}

impl Unresolved {
    /// The grant's own folder or file.
    pub fn root(&self) -> &Path {
        &self.grant
    }
    pub fn resolve(&self, guard: &Guard) -> FsResult<(PathBuf, GrantKind, bool)> {
        let mut p = self.grant.clone();
        for n in &self.rel {
            p.push(n);
        }
        let on_disk = match links::road(&self.grant, &p) {
            Ok(c) => c,
            Err(Stopped::Elsewhere) => return Err(FsError::outside()),
            Err(Stopped::Unread(e)) => return Err(map_io(Op::List, &e)),
            Err(Stopped::Missing { road, why }) => {
                if drive_away(&self.grant) {
                    return Err(FsError::unreachable());
                }
                // what is not there yet, or no more, is still a place in its folder: by the road that was walked
                links::to_be(&road).map_err(|_| map_io(Op::List, &why))?
            }
        };
        let inside = match self.kind {
            GrantKind::Directory => within(&self.grant, &on_disk),
            GrantKind::File => self.rel.is_empty() && same_path(&self.grant, &on_disk),
        };
        // nothing inside the app's own folders, whatever grant the path came through (MUST-1)
        if !inside || guard.touches_app(&on_disk) {
            return Err(FsError::outside());
        }
        Ok((on_disk, self.kind, self.rel.is_empty()))
    }
}

impl Store {
    pub fn open(data_dir: PathBuf, guard: Guard) -> Store {
        let mut s = Store { guard, data_dir, grants: vec![], live: HashMap::new(), by_entry: HashMap::new(), vault: HashMap::new() };
        if let Ok(text) = fs::read_to_string(s.file()) {
            if let Ok(p) = serde_json::from_str::<Persisted>(&text) {
                let stored = p.grants.len() + p.vault.len();
                // a grant the refusals would refuse is dropped, with every token under it (MUST-1). By its stored
                // path alone, which is the disk's own spelling: this runs before the window is there, and a drive
                // that never answers would keep it away. One whose folder leads elsewhere by now is refused when it
                // is used (`Unresolved::resolve`: what the disk says must be inside the grant)
                let kept: Vec<Grant> = p.grants.into_iter().filter(|g| {
                    !g.test && !match g.kind {
                        GrantKind::Directory => s.guard.refuses_folder(&g.path),
                        GrantKind::File => s.guard.refuses_file(&g.path),
                    }
                }).collect();
                // the test grant is never written here: it is registered again at each start, once it passes the refusals,
                // so a token under it is kept and reaches nothing until then
                s.vault = p.vault.into_iter().filter(|(_, e)| e.grant == "test" || kept.iter().any(|g| g.id == e.grant)).collect();
                // a grant no stored token names is unreachable after a restart: dropped
                s.grants = kept.into_iter().filter(|g| s.vault.values().any(|e| e.grant == g.id)).collect();
                if s.grants.len() + s.vault.len() != stored {
                    let _ = s.persist();
                }
            }
        }
        s
    }

    pub fn guard(&self) -> &Guard {
        &self.guard
    }

    fn file(&self) -> PathBuf {
        self.data_dir.join("grants.json")
    }

    fn persist(&self) -> FsResult<()> {
        let p = Persisted { version: 1, grants: self.grants.iter().filter(|g| !g.test).cloned().collect(), vault: self.vault.clone() };
        let text = serde_json::to_vec_pretty(&p).map_err(|e| FsError::new("UnknownError", e.to_string()))?;
        let tmp = self.data_dir.join(format!("grants.json.{}.tmp", random_hex(4)));
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(&self.data_dir)?;
            let mut f = fs::File::create(&tmp)?;
            f.write_all(&text)?;
            f.sync_all()?;
            drop(f);
            fs::rename(&tmp, self.file())?;
            Ok(())
        };
        write().map_err(|e| {
            let _ = fs::remove_file(&tmp);
            FsError::new("UnknownError", format!("The app could not keep its list of folders: {e}"))
        })
    }

    /// A folder or file the dialog returned becomes a grant (validated by the caller).
    pub fn add_grant(&mut self, path: PathBuf, kind: GrantKind, test: bool) -> FsResult<String> {
        if let Some(g) = self.grants.iter().find(|g| g.kind == kind && same_path(&g.path, &path)) {
            let id = g.id.clone();
            return Ok(self.mint(Entry { grant: id, rel: vec![], kind: Some(kind) }));
        }
        let id = if test { "test".to_string() } else { random_hex(8) };
        self.grants.retain(|g| g.id != id);
        self.grants.push(Grant { id: id.clone(), path, kind, test });
        if !test {
            self.persist()?;
        }
        Ok(self.mint(Entry { grant: id, rel: vec![], kind: Some(kind) }))
    }

    pub fn grant(&self, id: &str) -> Option<&Grant> {
        self.grants.iter().find(|g| g.id == id)
    }

    pub fn grant_paths(&self) -> Vec<PathBuf> {
        self.grants.iter().map(|g| g.path.clone()).collect()
    }

    /// One token per entry, by its names as spelled: two spellings of one file are two tokens, and whether
    /// they are one file is the disk's to say (`fs_same`). Nothing is asked of the disk here.
    pub fn mint(&mut self, entry: Entry) -> String {
        if let Some(t) = self.by_entry.get(&entry) {
            return t.clone();
        }
        let token = format!("ow1.{}", random_hex(16));
        self.live.insert(token.clone(), entry.clone());
        self.by_entry.insert(entry, token.clone());
        token
    }

    pub fn entry(&self, token: &str) -> FsResult<Entry> {
        self.live.get(token).or_else(|| self.vault.get(token)).cloned().ok_or_else(FsError::unknown_token)
    }

    /// The entry's path on disk, refused unless the disk resolves it inside its grant. For the tests alone:
    /// the app never asks the disk with the store in its hand (`Fs::asked`).
    #[cfg(test)]
    pub fn path_of(&self, entry: &Entry) -> FsResult<(PathBuf, GrantKind, bool)> {
        self.unresolved(entry)?.resolve(&self.guard)
    }

    /// The same in two halves: what the store knows, then the disk's answer, which needs no store. A drive
    /// that answers late is then waited for with the store let go.
    pub fn unresolved(&self, entry: &Entry) -> FsResult<Unresolved> {
        let g = self.grant(&entry.grant).ok_or_else(FsError::unknown_token)?;
        Ok(Unresolved { grant: g.path.clone(), kind: g.kind, rel: entry.rel.clone() })
    }

    /// The vault (S1): a stored handle's token, kept in the data folder before this returns.
    pub fn keep(&mut self, token: &str) -> FsResult<String> {
        let entry = self.entry(token)?;
        let vt = format!("owv1.{}", random_hex(16));
        self.vault.insert(vt.clone(), entry);
        if let Err(e) = self.persist() {
            self.vault.remove(&vt);
            return Err(e);
        }
        Ok(vt)
    }

    pub fn load(&self, vt: &str) -> Option<Entry> {
        let e = self.vault.get(vt)?;
        self.grant(&e.grant)?;
        Some(e.clone())
    }

    /// What an entry is, as far as it is known without its disk: a grant's own top is what was granted.
    pub fn kind_of(&self, e: &Entry) -> Option<GrantKind> {
        e.kind.or_else(|| self.grant(&e.grant).filter(|_| e.rel.is_empty()).map(|g| g.kind))
    }

    /// The disk's answer for an entry stored before its kind was kept: kept now, so it is asked once. Not
    /// written, it is asked again after a restart.
    pub fn know_kind(&mut self, vt: &str, kind: GrantKind) {
        if let Some(e) = self.vault.get_mut(vt) {
            e.kind = Some(kind);
            let _ = self.persist();
        }
    }

    /// An entry as one stored before its kind was kept.
    #[cfg(test)]
    pub fn forget_kind(&mut self, vt: &str) {
        self.vault.get_mut(vt).unwrap().kind = None;
        self.persist().unwrap();
    }

    /// Dropping one token never revokes a grant another token shares.
    pub fn drop_token(&mut self, vt: &str) -> FsResult<()> {
        if self.vault.remove(vt).is_none() {
            return Err(FsError::unknown_token());
        }
        self.persist()
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }
}

/// §9.11: a staging file is recorded in the data folder before it is made, and
/// the record goes when its write settles. A kill leaves the record: the next
/// start removes the staging file it names.
#[derive(Clone)]
pub struct StagingJournal {
    dir: PathBuf,
}

impl StagingJournal {
    pub fn new(data_dir: &Path) -> Self {
        StagingJournal { dir: data_dir.join("staging") }
    }
    pub fn record(&self, staging: &Path) -> std::io::Result<PathBuf> {
        fs::create_dir_all(&self.dir)?;
        let rec = self.dir.join(random_hex(8));
        let mut f = fs::File::create(&rec)?;
        f.write_all(staging.as_os_str().to_string_lossy().as_bytes())?;
        f.sync_all()?;
        Ok(rec)
    }
    pub fn settle(&self, rec: &Path) {
        let _ = fs::remove_file(rec);
    }
    /// A write that ends without landing: its staging file is removed, and the record goes with it. The record
    /// stays while the file may still be there (its drive is away, or would not let go of it), so that a later
    /// start removes it.
    pub fn clear(&self, staging: &Path, rec: &Path) -> bool {
        let removed = fs::remove_file(disk(staging));
        let gone = match &removed {
            Ok(()) => true,
            // no such file: gone, if its folder is there to say so
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => staging.parent().is_some_and(|d| fs::metadata(disk(d)).is_ok()),
            // a name no file can have (the file's own, made longer): it was never made
            Err(e) if e.kind() == std::io::ErrorKind::InvalidFilename => true,
            Err(_) => false,
        };
        if gone {
            self.settle(rec);
        }
        removed.is_ok()
    }
    /// The records there are now. Read before the app writes anything: those are the ones a kill left.
    pub fn left(&self) -> Vec<PathBuf> {
        fs::read_dir(&self.dir).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default()
    }
    /// The staging files these records name are removed: how many were. It asks each one's drive, so it runs
    /// on a thread of its own, never before the window is there.
    pub fn sweep(&self, left: &[PathBuf]) -> usize {
        let mut n = 0;
        for rec in left {
            let named = fs::read_to_string(rec).ok().map(|t| PathBuf::from(t.trim()));
            match named.filter(|t| t.file_name().is_some_and(|s| crate::names::is_staging_name(&s.to_string_lossy()))) {
                Some(t) => match links::road(&t, &t) {
                    Ok(there) | Err(Stopped::Missing { road: there, .. }) => n += usize::from(self.clear(&there, rec)),
                    // a name no file can have: it was never made
                    Err(Stopped::Unread(e)) if e.kind() == std::io::ErrorKind::InvalidFilename => self.settle(rec),
                    // its folder is away, or has become a link to another computer: not followed, and the record stays
                    Err(_) => {}
                },
                None => self.settle(rec), // half written, or no staging file's name: nothing to find by it
            }
        }
        n
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ow-grants-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::canonicalize(&d).unwrap()
    }

    /// A grant on a drive that never answers: the store opens all the same, and what a kill left there is
    /// cleared apart, its record kept for as long as its file may still be there.
    #[test]
    fn the_store_opens_and_a_record_stays_while_a_drive_is_away() {
        let _mine = dead_drive::mine();
        let d = folder("away");
        let (data, world) = (d.join("data"), d.join("world"));
        fs::create_dir_all(&world).unwrap();
        let mut s = Store::open(data.clone(), Guard::default());
        let t = s.add_grant(world.clone(), GrantKind::Directory, false).unwrap();
        let vt = s.keep(&t).unwrap();
        let journal = StagingJournal::new(&data);
        let names = [".a.json.owstage-0123456789abcdef", ".b.json.owstage-0123456789abcdef"].map(|n| world.join(n));
        for n in &names {
            fs::write(n, b"half").unwrap();
            journal.record(n).unwrap();
        }
        fs::write(data.join("staging").join("half-written"), b"").unwrap();

        dead_drive::set(Some(world.clone()));
        let (tx, opened) = std::sync::mpsc::channel();
        let at = data.clone();
        std::thread::spawn(move || tx.send(Store::open(at, Guard::default())));
        let s = opened.recv_timeout(std::time::Duration::from_secs(20));
        dead_drive::set(None);
        assert!(s.expect("the store waited for the drive").load(&vt).is_some());

        // the drive is away: its folder is not there, nor the files
        let away = d.join("away");
        fs::rename(&world, &away).unwrap();
        assert_eq!(journal.left().len(), 3);
        assert_eq!(journal.sweep(&journal.left()), 0);
        assert_eq!(journal.left().len(), 2, "the records stay; the one that names nothing goes");
        // it is back, one of the two files gone meanwhile
        fs::rename(&away, &world).unwrap();
        fs::remove_file(&names[1]).unwrap();
        assert_eq!(journal.sweep(&journal.left()), 1);
        assert!(journal.left().is_empty() && !names[0].exists());
        fs::remove_dir_all(&d).unwrap();
    }

    /// What a grant's folder answers, its own path asked and a file's in it.
    fn answers_of(grant: &Path) -> [&'static str; 2] {
        [vec![], vec!["world.json".to_string()]].map(|rel| {
            let there = Unresolved { grant: grant.into(), kind: GrantKind::Directory, rel }.resolve(&Guard::default());
            // a place that is not there resolves all the same: who then asks for it is told that it is not found
            there.map_or_else(|e| e.name, |(p, ..)| if p.exists() { "there" } else { "not found" })
        })
    }

    #[test]
    fn a_folder_that_is_not_there_is_told_from_a_drive_that_is_away() {
        let d = folder("whose");
        let world = d.join("Worlds").join("Marshland");
        fs::create_dir_all(&world).unwrap();
        assert_eq!(answers_of(&world), ["there", "not found"]);
        // the folder gone, then the one it stood in: their drive answers
        fs::remove_dir(&world).unwrap();
        assert_eq!(answers_of(&world), ["not found"; 2]);
        fs::remove_dir(d.join("Worlds")).unwrap();
        assert_eq!(answers_of(&world), ["not found"; 2]);
        fs::remove_dir_all(&d).unwrap();

        #[cfg(windows)]
        {
            let nobodys = ('D'..='Z').rev().map(|l| PathBuf::from(format!(r"\\?\{l}:\"))).find(|root| fs::metadata(root).is_err()).expect("a letter nobody has");
            assert_eq!(answers_of(&nobodys.join("Worlds").join("Marshland")), ["UnreachableError"; 2]);
        }
        #[cfg(not(windows))]
        for place in ["/Volumes", "/media/ana", "/run/media/ana", "/mnt", "/run/user/54321/gvfs"] {
            assert_eq!(answers_of(&Path::new(place).join("nobody-has-this-disk").join("Marshland")), ["UnreachableError"; 2], "{place}");
        }
    }

    /// A machine that is not there (an address kept for documents): error 53, after some twenty seconds.
    #[cfg(windows)]
    #[test]
    #[ignore = "twenty seconds of waiting for the network"]
    fn a_share_whose_machine_is_off_is_away() {
        assert_eq!(answers_of(Path::new(r"\\?\UNC\192.0.2.1\worlds\Marshland")), ["UnreachableError"; 2]);
    }

    /// Whether this volume takes two spellings that differ in case as one file, measured on the disk.
    fn volume_folds(d: &Path) -> bool {
        fs::write(d.join("CaseProbe"), b"x").unwrap();
        fs::metadata(d.join("caseprobe")).is_ok()
    }

    #[test]
    fn case_folds_on_windows_never_on_linux_and_as_the_volume_says_on_macos() {
        let d = folder("case");
        let measured = volume_folds(&d);
        #[cfg(windows)]
        assert!(folds_case(&d));
        #[cfg(target_os = "macos")]
        assert_eq!(folds_case(&d), measured, "pathconf against the disk");
        #[cfg(all(not(windows), not(target_os = "macos")))]
        assert!(!folds_case(&d), "measured on the disk: {measured}");
        // a path that does not exist yet is asked at the folder above it
        assert_eq!(folds_case(&d.join("not").join("yet")), folds_case(&d));
        let _ = measured;
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn containment_folds_case_only_where_the_volume_does() {
        let d = folder("within");
        let upper = d.join("Worlds").join("Ana");
        let lower = d.join("worlds").join("ana").join("elements");
        assert!(within(&d.join("Worlds"), &upper.join("elements")), "the same spelling is always inside");
        assert!(!within(&upper, &d.join("Worlds")), "a parent is never inside its child");
        assert!(!within(&d.join("Worlds").join("An"), &upper), "a name's start is not the name");
        assert_eq!(within(&upper, &lower), folds_case(&d), "another case is inside only where case folds");
        assert_eq!(same_path(&d.join("A.json"), &d.join("a.json")), folds_case(&d));
        fs::remove_dir_all(&d).unwrap();
    }

    /// The gate's case, by the rule apart from this machine's disk: a volume that folds case mounted
    /// at `/Volumes/CS/Mnt` under one that does not. `/Volumes/CS/mnt` is not there, so
    /// `/Volumes/CS/mnt/World/secret.json` is not inside the grant `/Volumes/CS/Mnt/World`, though the
    /// grant's own volume folds; the folding volume's own other spelling is.
    #[test]
    fn a_case_sibling_on_a_volume_that_does_not_fold_is_refused() {
        use std::collections::HashMap;
        let disk: HashMap<&str, (u64, u64)> = [
            ("/", (1, 2)),
            ("/Volumes", (1, 3)),
            ("/Volumes/CS", (2, 2)),
            ("/Volumes/CS/Mnt", (3, 2)),
            ("/Volumes/CS/Mnt/World", (3, 10)),
            ("/Volumes/CS/Mnt/world", (3, 10)), // the folding volume answers either spelling
            ("/Volumes/CS/Mnt/World/secret.json", (3, 11)),
            ("/Volumes/CS/Mnt/world/secret.json", (3, 11)),
            ("/Volumes/CS/worlds", (2, 20)), // two folders on the case-sensitive volume
            ("/Volumes/CS/Worlds", (2, 21)),
            ("/Volumes/X", (4, 2)),
        ]
        .into_iter()
        .collect();
        let id = |p: &Path| match disk.get(p.to_str().unwrap()) {
            Some((d, i)) => Identity::Is(*d, *i),
            None if p.to_str().unwrap().starts_with("/Volumes/X") => Identity::Unknown,
            None => Identity::Missing,
        };
        let folds = |p: &Path| p.starts_with("/Volumes/CS/Mnt");
        let same = |a: &str, b: &str| same_but_case(Path::new(a), Path::new(b), &id, &folds);
        // the gate's probe: the prefix of the root's length, /Volumes/CS/mnt/World, is not there
        assert!(!same("/Volumes/CS/Mnt/World", "/Volumes/CS/mnt/World"));
        // on the folding volume another spelling is the same folder
        assert!(same("/Volumes/CS/Mnt/World", "/Volumes/CS/Mnt/world"));
        // two folders on the case-sensitive volume are two
        assert!(!same("/Volumes/CS/Worlds", "/Volumes/CS/worlds"));
        // neither there: one place only where the folder above folds
        assert!(same("/Volumes/CS/Mnt/New", "/Volumes/CS/Mnt/new"));
        assert!(!same("/Volumes/CS/New", "/Volumes/CS/new"));
        assert!(!same("/Volumes/CS/mnt/New", "/Volumes/CS/Mnt/New"), "a missing parent is not the folder");
        // the disk would not say: exact
        assert!(!same("/Volumes/X/A", "/Volumes/X/a"));
        assert!(same("/Volumes/X/A", "/Volumes/X/A"));
    }

    /// Off Windows, the real disk: a folder and its other spelling are one place where the volume
    /// folds (it answers the other spelling with the same file) and two where it does not; a path
    /// that is not there is never the folder that is.
    #[cfg(not(windows))]
    #[test]
    fn the_disk_says_whether_two_spellings_are_one_place() {
        let d = folder("ident");
        fs::create_dir_all(d.join("Worlds")).unwrap();
        let folds = volume_folds(&d);
        let same = same_but_case(&d.join("Worlds"), &d.join("worlds"), &lstat_identity, &|_| false);
        assert_eq!(same, folds, "the disk's own answer");
        assert_eq!(lstat_identity(&d.join("nothing").join("here")), Identity::Missing);
        assert!(!same_but_case(&d.join("Worlds"), &d.join("Nothing"), &lstat_identity, &|_| true), "one there, one not");
        fs::remove_dir_all(&d).unwrap();
    }

    /// macOS, the gate's case on real volumes: a case-sensitive disk image with a case-insensitive
    /// one mounted inside it at `Mnt`. A grant on the inner volume does not reach the outer volume's
    /// `mnt`, though the grant's volume folds; on the inner volume another spelling is inside.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_folding_volume_mounted_in_a_case_sensitive_one() {
        use std::process::Command;
        let d = folder("mounts");
        let attach = |dmg: &Path, at: &Path| Command::new("hdiutil").args(["attach", "-nobrowse", "-noverify", "-mountpoint"]).arg(at).arg(dmg).output().unwrap();
        let make = |dmg: &Path, fs_name: &str, name: &str| Command::new("hdiutil").args(["create", "-size", "8m", "-fs", fs_name, "-volname", name]).arg(dmg).output().unwrap();
        let (cs_dmg, ci_dmg, cs) = (d.join("cs.dmg"), d.join("ci.dmg"), d.join("cs"));
        let made = make(&cs_dmg, "Case-sensitive APFS", "OWCS");
        let made2 = make(&ci_dmg, "APFS", "OWCI");
        fs::create_dir_all(&cs).unwrap();
        let on = made.status.success() && made2.status.success() && attach(&cs_dmg, &cs).status.success();
        if !on {
            let why = format!("{made:?} {made2:?}");
            let _ = fs::remove_dir_all(&d);
            assert!(std::env::var_os("CI").is_none(), "the runner could not make the disk images: {why}");
            eprintln!("no disk images here: {why}");
            return;
        }
        let mnt = cs.join("Mnt");
        fs::create_dir_all(&mnt).unwrap();
        // a mount inside a volume this user mounted is refused to the user (measured on the runner):
        // the runner's own passwordless sudo mounts it, and opens its top to this user
        let mut inner = attach(&ci_dmg, &mnt);
        let mut by_root = false;
        if !inner.status.success() {
            inner = Command::new("sudo").args(["-n", "hdiutil", "attach", "-nobrowse", "-noverify", "-mountpoint"]).arg(&mnt).arg(&ci_dmg).output().unwrap();
            by_root = inner.status.success();
            if by_root {
                let _ = Command::new("sudo").args(["-n", "chmod", "0777"]).arg(&mnt).output();
            }
        }
        let check = || {
            assert!(inner.status.success(), "{inner:?}");
            let world = mnt.join("World");
            fs::create_dir_all(&world).unwrap();
            fs::write(world.join("secret.json"), b"x").unwrap();
            assert!(!folds_case(&cs), "the outer volume is case-sensitive");
            assert!(folds_case(&world), "the inner volume folds case");
            // the gate's probe, refused: /…/cs/mnt is not there on the outer volume
            assert!(!within(&world, &cs.join("mnt").join("World").join("secret.json")));
            // the inner volume's own other spelling, inside
            assert!(within(&world, &mnt.join("world").join("secret.json")));
            // a folder that is there on the outer volume in the other case is two places
            fs::create_dir_all(cs.join("Other")).unwrap();
            fs::create_dir_all(cs.join("other")).unwrap();
            assert!(!within(&cs.join("Other"), &cs.join("other").join("x.json")));
        };
        let held = std::panic::catch_unwind(std::panic::AssertUnwindSafe(check));
        if by_root {
            let _ = Command::new("sudo").args(["-n", "hdiutil", "detach", "-force"]).arg(&mnt).output();
        } else {
            let _ = Command::new("hdiutil").args(["detach", "-force"]).arg(&mnt).output();
        }
        let _ = Command::new("hdiutil").args(["detach", "-force"]).arg(&cs).output();
        let _ = fs::remove_dir_all(&d);
        if let Err(e) = held {
            std::panic::resume_unwind(e);
        }
    }

    #[test]
    fn one_token_per_entry_by_its_names_as_spelled() {
        let d = folder("mint");
        let mut s = Store::open(d.join("data"), Guard::default());
        let grant = d.join("world");
        fs::create_dir_all(&grant).unwrap();
        let root = s.add_grant(grant, GrantKind::Directory, true).unwrap();
        let g = s.entry(&root).unwrap().grant;
        let entry = |name: &str, kind| Entry { grant: g.clone(), rel: vec![name.into()], kind: Some(kind) };
        let a = s.mint(entry("Ana.json", GrantKind::File));
        assert_eq!(a, s.mint(entry("Ana.json", GrantKind::File)), "the same entry, the same token");
        // the other spelling has a token of its own, and so has a folder where the file was
        assert_ne!(a, s.mint(entry("ana.json", GrantKind::File)));
        assert_ne!(a, s.mint(entry("Ana.json", GrantKind::Directory)));
        assert_eq!(a, s.mint(entry("Ana.json", GrantKind::File)), "and keeps it");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn beside_the_exe_the_own_file_is_named_as_the_volume_compares() {
        let d = folder("beside");
        let g = Guard { app: vec![], exact: vec![], beside_exe: Some((d.clone(), "OnlyWorlds.AppImage".into())) };
        assert!(g.guards_beside_exe(&d.join("OnlyWorlds.AppImage")));
        assert!(g.guards_beside_exe(&d.join("onlyworlds.appimage")));
        // the guard holds the name lower-cased (`guard()`): the binary's own spelling still matches
        let lower = Guard { app: vec![], exact: vec![], beside_exe: Some((d.clone(), "onlyworlds".into())) };
        assert!(lower.guards_beside_exe(&d.join("OnlyWorlds")));
        assert!(g.guards_beside_exe(&d.join("helper.DLL")));
        assert!(!g.guards_beside_exe(&d.join("notes.json")));
        assert!(!g.guards_beside_exe(&d.join("sub").join("OnlyWorlds.AppImage")));
        fs::remove_dir_all(&d).unwrap();
    }
}
