//! The adapter's native side (§2b, §8): the shell's own commands, never the fs
//! plugin. Every command checks the calling window (the main window, on the
//! app's own origin), its token, and each child name; every path is resolved
//! through the disk and refused outside its grant. Writes are staged beside the
//! destination and committed whole at `close` (the File System standard).

use crate::errors::{map_io, FsError, FsResult, Op};
use crate::grants::{random_hex, within, Entry, GrantKind, StagingJournal, Store};
use crate::names::{is_staging_name, valid_child_name};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
#[cfg(windows)]
use std::os::windows::fs::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{State, Webview};

#[cfg(windows)]
const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

// ---- the disk's readings, on each system ----

/// A link of any kind, read without following it: on Windows a reparse point (junction, link,
/// mount point), elsewhere a symbolic link. A link is followed only to see where it leads.
#[cfg(windows)]
fn is_link(lm: &fs::Metadata) -> bool {
    lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}
#[cfg(not(windows))]
fn is_link(lm: &fs::Metadata) -> bool {
    lm.file_type().is_symlink()
}

/// A file this app may not write: on Windows its read-only attribute; elsewhere this user has no
/// write bit in its mode (`unix_read_only`).
#[cfg(windows)]
fn is_read_only(m: &fs::Metadata) -> bool {
    m.file_attributes() & FILE_ATTRIBUTE_READONLY != 0
}
#[cfg(not(windows))]
fn is_read_only(m: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    // SAFETY: these read the calling process's own ids; they cannot fail.
    let (uid, gid) = unsafe { (libc::geteuid(), libc::getegid()) };
    unix_read_only(m.mode(), m.uid(), m.gid(), uid, gid, &groups())
}

/// This process's other groups.
#[cfg(not(windows))]
fn groups() -> Vec<u32> {
    // SAFETY: asked for the count first, then filled into a buffer of that size.
    unsafe {
        let n = libc::getgroups(0, std::ptr::null_mut());
        if n <= 0 {
            return vec![];
        }
        let mut g = vec![0 as libc::gid_t; n as usize];
        let n = libc::getgroups(n, g.as_mut_ptr());
        g.truncate(n.max(0) as usize);
        g.into_iter().map(|x| x as u32).collect()
    }
}

/// The Unix rule for read-only: the write bit of the class this user falls in (the owner, else a
/// group of theirs, else everyone else) is clear. The superuser writes everything.
#[cfg(any(not(windows), test))]
fn unix_read_only(mode: u32, owner: u32, group: u32, uid: u32, gid: u32, groups: &[u32]) -> bool {
    if uid == 0 {
        return false;
    }
    let bit = if owner == uid {
        0o200
    } else if group == gid || groups.contains(&group) {
        0o020
    } else {
        0o002
    };
    mode & bit == 0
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
    pub writers: Mutex<HashMap<String, Writer>>,
    pub journal: StagingJournal,
}

impl Fs {
    /// Every open write abandoned (the app is leaving): its staging file goes, the old file stays.
    pub fn abandon_all(&self) {
        let mut w = self.writers.lock().unwrap();
        for (_, mut wr) in w.drain() {
            wr.file.take();
            let _ = fs::remove_file(&wr.staging);
            self.journal.settle(&wr.rec);
        }
    }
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

fn kind_of(m: &fs::Metadata) -> &'static str {
    if m.is_dir() { "directory" } else { "file" }
}

fn file_name_of(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

/// A reparse point (junction, link, mount point) is followed only to see where
/// it leads: an entry that leads out of its grant is never given a token.
fn leads_inside(store: &Store, entry: &Entry, p: &Path) -> bool {
    let Some(g) = store.grant(&entry.grant) else { return false };
    match fs::canonicalize(p) {
        Ok(c) => within(&g.path, &c),
        Err(_) => false,
    }
}

/// The folder a token names, as a directory on disk.
fn dir_of(store: &Store, token: &str) -> FsResult<(Entry, PathBuf)> {
    let entry = store.entry(token)?;
    let (p, gk, is_root) = store.path_of(&entry)?;
    if gk == GrantKind::File && is_root {
        return Err(FsError::type_mismatch());
    }
    match fs::metadata(&p) {
        Ok(m) if m.is_dir() => Ok((entry, p)),
        Ok(_) => Err(FsError::type_mismatch()),
        Err(e) => Err(map_io(Op::List, &e)),
    }
}

#[tauri::command(async)]
pub fn fs_child(webview: Webview, fsx: State<'_, Fs>, token: String, name: String, kind: String, create: bool) -> FsResult<Desc> {
    atlas_only(&webview)?;
    if !valid_child_name(&name) || is_staging_name(&name) {
        return Err(FsError::bad_name());
    }
    let want_dir = match kind.as_str() {
        "directory" => true,
        "file" => false,
        _ => return Err(FsError::new("TypeError", "kind must be file or directory")),
    };
    let mut store = fsx.store.lock().unwrap();
    let (entry, dir) = dir_of(&store, &token)?;
    let child = dir.join(&name);
    if store.guard().touches_app(&child) {
        return Err(FsError::outside()); // the app's own folders (MUST-1)
    }
    if create && !want_dir && store.guard().guards_beside_exe(&child) && fs::symlink_metadata(&child).is_err() {
        return Err(FsError::beside_exe()); // nothing planted beside the exe (P18)
    }
    let disk_name = match fs::symlink_metadata(&child) {
        Ok(lm) => {
            if is_link(&lm) && !leads_inside(&store, &entry, &child) {
                return Err(FsError::outside());
            }
            let m = fs::metadata(&child).map_err(|e| map_io(Op::List, &e))?;
            if m.is_dir() != want_dir || !plain(&m) {
                return Err(FsError::type_mismatch());
            }
            // the disk's spelling of the name (another case may have been asked for)
            if is_link(&lm) {
                name.clone()
            } else {
                fs::canonicalize(&child).map(|c| file_name_of(&c)).unwrap_or_else(|_| name.clone())
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if !create {
                return Err(FsError::not_found());
            }
            let made = if want_dir {
                fs::create_dir(&child)
            } else {
                fs::OpenOptions::new().write(true).create_new(true).open(&child).map(|_| ())
            };
            match made {
                Ok(()) => name.clone(),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    let m = fs::metadata(&child).map_err(|e| map_io(Op::Create, &e))?;
                    if m.is_dir() != want_dir {
                        return Err(FsError::type_mismatch());
                    }
                    name.clone()
                }
                Err(e) => return Err(map_io(Op::Create, &e)),
            }
        }
        Err(e) => return Err(map_io(Op::List, &e)),
    };
    let mut rel = entry.rel.clone();
    rel.push(disk_name.clone());
    let t = store.mint(Entry { grant: entry.grant.clone(), rel });
    Ok(Desc { token: t, name: disk_name, kind: if want_dir { "directory" } else { "file" } })
}

#[tauri::command(async)]
pub fn fs_list(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<Vec<Desc>> {
    atlas_only(&webview)?;
    let mut store = fsx.store.lock().unwrap();
    let (entry, dir) = dir_of(&store, &token)?;
    let mut out = vec![];
    let rd = fs::read_dir(&dir).map_err(|e| map_io(Op::List, &e))?;
    for de in rd {
        let de = de.map_err(|e| map_io(Op::List, &e))?;
        let name = de.file_name().to_string_lossy().to_string();
        if is_staging_name(&name) {
            continue;
        }
        let p = de.path();
        if store.guard().touches_app(&p) || store.guard().holds_app(&p) {
            continue; // the app's own folders are never listed (MUST-1)
        }
        let Ok(lm) = fs::symlink_metadata(&p) else { continue };
        if !listable(&lm) {
            continue; // off Windows: a FIFO, a socket or a device is not listed
        }
        let kind = if is_link(&lm) {
            if !leads_inside(&store, &entry, &p) {
                continue; // a link that leads out of the grant is not listed
            }
            match fs::metadata(&p) { Ok(m) if plain(&m) => kind_of(&m), _ => continue }
        } else {
            kind_of(&lm)
        };
        let mut rel = entry.rel.clone();
        rel.push(name.clone());
        let t = store.mint(Entry { grant: entry.grant.clone(), rel });
        out.push(Desc { token: t, name, kind });
    }
    Ok(out)
}

fn file_path(store: &Store, token: &str) -> FsResult<PathBuf> {
    let entry = store.entry(token)?;
    let (p, _, _) = store.path_of(&entry)?;
    Ok(p)
}

#[tauri::command(async)]
pub fn fs_stat(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<Stat> {
    atlas_only(&webview)?;
    let p = file_path(&fsx.store.lock().unwrap(), &token)?;
    let m = fs::metadata(&p).map_err(|e| map_io(Op::Read, &e))?;
    Ok(Stat { kind: kind_of(&m), size: m.len(), last_modified: mtime_ms(&m), name: file_name_of(&p) })
}

/// One trip: a header (u32 length, then JSON of the stat) and the file's bytes.
#[tauri::command(async)]
pub fn fs_read(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<Response> {
    atlas_only(&webview)?;
    let p = file_path(&fsx.store.lock().unwrap(), &token)?;
    let m = fs::metadata(&p).map_err(|e| map_io(Op::Read, &e))?;
    if m.is_dir() || !plain(&m) {
        return Err(FsError::type_mismatch());
    }
    let mut f = fs::File::open(&p).map_err(|e| map_io(Op::Read, &e))?;
    let mut bytes = Vec::with_capacity(m.len() as usize);
    f.read_to_end(&mut bytes).map_err(|e| map_io(Op::Read, &e))?;
    let stat = Stat { kind: "file", size: bytes.len() as u64, last_modified: mtime_ms(&m), name: file_name_of(&p) };
    Ok(Response::new(frame(&serde_json::to_vec(&stat).unwrap(), &bytes)))
}

fn frame(head: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + head.len() + body.len());
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(head);
    out.extend_from_slice(body);
    out
}

#[derive(Serialize)]
struct TreeEntry {
    path: Vec<String>,
    token: String,
    kind: &'static str,
    size: u64,
    #[serde(rename = "lastModified")]
    last_modified: u64,
    offset: usize,
    len: usize,
    unreadable: bool,
}

/// P10's third time (§9.8, test build with OW_DESKTOP_ONE_TRIP=1 only): a
/// folder read in one trip, every entry under it with its bytes.
#[tauri::command(async)]
pub fn fs_tree(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<Response> {
    atlas_only(&webview)?;
    if !crate::shell::one_trip() {
        return Err(FsError::not_allowed("The one-trip read is off in this build."));
    }
    let mut store = fsx.store.lock().unwrap();
    let (entry, dir) = dir_of(&store, &token)?;
    let mut entries = vec![];
    let mut body = vec![];
    let mut stack = vec![(dir, vec![])];
    while let Some((d, at)) = stack.pop() {
        let rd = fs::read_dir(&d).map_err(|e| map_io(Op::List, &e))?;
        for de in rd.flatten() {
            let name = de.file_name().to_string_lossy().to_string();
            if is_staging_name(&name) {
                continue;
            }
            let p = de.path();
            if store.guard().touches_app(&p) || store.guard().holds_app(&p) {
                continue;
            }
            let Ok(lm) = fs::symlink_metadata(&p) else { continue };
            if !listable(&lm) {
                continue;
            }
            let mut rel_here: Vec<String> = at.clone();
            rel_here.push(name.clone());
            let mut rel = entry.rel.clone();
            rel.extend(rel_here.iter().cloned());
            if is_link(&lm) && !leads_inside(&store, &entry, &p) {
                continue;
            }
            let Ok(m) = fs::metadata(&p) else { continue };
            if !plain(&m) {
                continue;
            }
            let t = store.mint(Entry { grant: entry.grant.clone(), rel });
            if m.is_dir() {
                entries.push(TreeEntry { path: rel_here.clone(), token: t, kind: "directory", size: 0, last_modified: mtime_ms(&m), offset: 0, len: 0, unreadable: false });
                stack.push((p, rel_here));
            } else {
                let offset = body.len();
                let ok = fs::File::open(&p).and_then(|mut f| f.read_to_end(&mut body)).is_ok();
                if !ok {
                    body.truncate(offset);
                }
                entries.push(TreeEntry { path: rel_here, token: t, kind: "file", size: m.len(), last_modified: mtime_ms(&m), offset, len: body.len() - offset, unreadable: !ok });
            }
        }
    }
    Ok(Response::new(frame(&serde_json::to_vec(&entries).unwrap(), &body)))
}

#[tauri::command(async)]
pub fn fs_remove(webview: Webview, fsx: State<'_, Fs>, token: String, name: String, recursive: bool) -> FsResult<()> {
    atlas_only(&webview)?;
    if !valid_child_name(&name) || is_staging_name(&name) {
        return Err(FsError::bad_name());
    }
    let store = fsx.store.lock().unwrap();
    let (entry, dir) = dir_of(&store, &token)?;
    let child = dir.join(&name);
    // the app's own folders: never removed, nor anything that holds one (MUST-1)
    {
        let on_disk = crate::grants::resolve_on_disk(&child).unwrap_or_else(|_| child.clone());
        if store.guard().touches_app(&on_disk) || store.guard().holds_app(&on_disk) {
            return Err(FsError::outside());
        }
        // beside the exe: its own file, an .exe or a .dll, and the folder holding the exe (P18)
        if store.guard().guards_beside_exe(&on_disk) || store.guard().holds_exe(&on_disk) {
            return Err(FsError::beside_exe());
        }
    }
    let lm = fs::symlink_metadata(&child).map_err(|e| map_io(Op::Remove, &e))?;
    // a link that leads out of the grant is not the page's to name (it is never listed either)
    if is_link(&lm) && !leads_inside(&store, &entry, &child) {
        return Err(FsError::outside());
    }
    drop(store);
    remove_entry(&child, &lm, recursive)
}

/// A link is removed alone, never followed (§8: "removes the link alone and nothing behind it").
fn remove_entry(p: &Path, lm: &fs::Metadata, recursive: bool) -> FsResult<()> {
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

#[tauri::command(async)]
pub fn fs_resolve(webview: Webview, fsx: State<'_, Fs>, token: String, descendant: String) -> FsResult<Option<Vec<String>>> {
    atlas_only(&webview)?;
    let store = fsx.store.lock().unwrap();
    let a = store.entry(&token)?;
    let b = store.entry(&descendant)?;
    let (pa, _, _) = store.path_of(&a)?;
    let (pb, _, _) = store.path_of(&b)?;
    if !within(&pa, &pb) {
        return Ok(None);
    }
    let na = pa.components().count();
    Ok(Some(pb.components().skip(na).map(|c| c.as_os_str().to_string_lossy().to_string()).collect()))
}

#[tauri::command(async)]
pub fn fs_same(webview: Webview, fsx: State<'_, Fs>, token: String, other: String) -> FsResult<bool> {
    atlas_only(&webview)?;
    let store = fsx.store.lock().unwrap();
    let (pa, _, _) = store.path_of(&store.entry(&token)?)?;
    let (pb, _, _) = store.path_of(&store.entry(&other)?)?;
    Ok(crate::grants::same_path(&pa, &pb))
}

// ---- staged writes ----

#[tauri::command(async)]
pub fn fs_write_open(webview: Webview, fsx: State<'_, Fs>, token: String, keep_existing: bool) -> FsResult<String> {
    atlas_only(&webview)?;
    let dest = {
        let store = fsx.store.lock().unwrap();
        let dest = file_path(&store, &token)?;
        let on_disk = crate::grants::resolve_on_disk(&dest).unwrap_or_else(|_| dest.clone());
        if store.guard().guards_beside_exe(&on_disk) {
            return Err(FsError::beside_exe()); // nothing replaced beside the exe (P18)
        }
        dest
    };
    let m = fs::metadata(&dest).map_err(|e| map_io(Op::Stage, &e))?;
    if m.is_dir() || !plain(&m) {
        return Err(FsError::type_mismatch());
    }
    if is_read_only(&m) {
        return Err(FsError::read_only());
    }
    let parent = dest.parent().ok_or_else(FsError::not_found)?;
    let staging = parent.join(format!(".{}.owstage-{}", file_name_of(&dest), random_hex(8)));
    let rec = fsx.journal.record(&staging).map_err(|e| map_io(Op::Stage, &e))?;
    let made = (|| -> FsResult<fs::File> {
        let mut f = fs::OpenOptions::new().read(true).write(true).create_new(true).open(&staging).map_err(|e| map_io(Op::Stage, &e))?;
        if keep_existing {
            let mut src = fs::File::open(&dest).map_err(|e| map_io(Op::Stage, &e))?;
            std::io::copy(&mut src, &mut f).map_err(|e| map_io(Op::Stage, &e))?;
        }
        Ok(f)
    })();
    match made {
        Ok(f) => {
            let id = format!("w.{}", random_hex(12));
            fsx.writers.lock().unwrap().insert(id.clone(), Writer { dest, staging, file: Some(f), rec });
            Ok(id)
        }
        Err(e) => {
            let _ = fs::remove_file(&staging);
            fsx.journal.settle(&rec);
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
#[tauri::command(async)]
pub fn fs_write(webview: Webview, fsx: State<'_, Fs>, request: Request<'_>) -> FsResult<()> {
    atlas_only(&webview)?;
    let writer = header(&request, "x-writer")?;
    let position: u64 = header(&request, "x-position")?.parse().map_err(|_| FsError::new("TypeError", "position is not a number"))?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err(FsError::new("TypeError", "the body must be bytes")) };
    let mut ws = fsx.writers.lock().unwrap();
    let w = ws.get_mut(&writer).ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    let f = w.file.as_mut().ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    f.seek(SeekFrom::Start(position)).map_err(|e| map_io(Op::Stage, &e))?;
    f.write_all(bytes).map_err(|e| map_io(Op::Stage, &e))?;
    Ok(())
}

#[tauri::command(async)]
pub fn fs_truncate(webview: Webview, fsx: State<'_, Fs>, writer: String, size: u64) -> FsResult<()> {
    atlas_only(&webview)?;
    let mut ws = fsx.writers.lock().unwrap();
    let w = ws.get_mut(&writer).ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    let f = w.file.as_mut().ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    f.set_len(size).map_err(|e| map_io(Op::Stage, &e))
}

#[tauri::command(async)]
pub fn fs_write_abort(webview: Webview, fsx: State<'_, Fs>, writer: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let mut w = fsx.writers.lock().unwrap().remove(&writer).ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    w.file.take();
    let _ = fs::remove_file(&w.staging);
    fsx.journal.settle(&w.rec);
    Ok(())
}

/// The commit: the staged bytes reach the disk, then replace the destination whole.
#[tauri::command(async)]
pub fn fs_write_close(webview: Webview, fsx: State<'_, Fs>, writer: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let mut w = fsx.writers.lock().unwrap().remove(&writer).ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
    let result = (|| -> FsResult<()> {
        let f = w.file.take().ok_or_else(|| FsError::new("TypeError", "This write is closed."))?;
        f.sync_all().map_err(|e| map_io(Op::Commit, &e))?;
        drop(f);
        crate::winfs::replace(&w.staging, &w.dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&w.staging);
    }
    fsx.journal.settle(&w.rec);
    result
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
    fn the_unix_rule_for_read_only() {
        let (me, mine, other) = (1000, 1000, 2000);
        // the owner's bit for the owner
        assert!(!unix_read_only(0o644, me, mine, me, mine, &[]));
        assert!(unix_read_only(0o444, me, mine, me, mine, &[]));
        assert!(unix_read_only(0o066, me, mine, me, mine, &[]), "the owner's own bit decides, not the group's");
        // a group of theirs, the main one or another
        assert!(!unix_read_only(0o664, other, mine, me, mine, &[]));
        assert!(!unix_read_only(0o664, other, 3000, me, mine, &[3000]));
        assert!(unix_read_only(0o646, other, mine, me, mine, &[]), "in the group, the group's bit decides");
        // everyone else
        assert!(!unix_read_only(0o602, other, other, me, mine, &[]));
        assert!(unix_read_only(0o664, other, other, me, mine, &[]));
        // the superuser writes everything
        assert!(!unix_read_only(0o444, other, other, 0, 0, &[]));
    }

    #[test]
    fn a_read_only_file_reads_as_read_only() {
        let d = folder("ro");
        let f = d.join("a.json");
        fs::write(&f, b"x").unwrap();
        assert!(!is_read_only(&fs::metadata(&f).unwrap()));
        let mut p = fs::metadata(&f).unwrap().permissions();
        p.set_readonly(true);
        fs::set_permissions(&f, p).unwrap();
        // Windows: the attribute; elsewhere: no write bit for this user (the superuser excepted)
        #[cfg(not(windows))]
        let expect = unsafe { libc::geteuid() } != 0;
        #[cfg(windows)]
        let expect = true;
        assert_eq!(is_read_only(&fs::metadata(&f).unwrap()), expect);
        // removed all the same, as Chrome removes it
        let lm = fs::symlink_metadata(&f).unwrap();
        remove_entry(&f, &lm, false).unwrap();
        assert!(!f.exists());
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
}
