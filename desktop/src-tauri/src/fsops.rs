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
#[cfg(not(windows))]
use self::off_windows::{FileTypeExt, MetadataExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{State, Webview};

const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

/// Off Windows: the two Windows readings this file makes of the disk, stubbed until the port's
/// second leg. A link reads as a link, so none is followed; nothing reads as read-only, so the
/// read-only refusal and the read-only remove never run here.
#[cfg(not(windows))]
mod off_windows {
    // port leg 2: no Windows attributes off Windows; a Unix rule for read-only (the mode's write
    // bits for this user), never `set_readonly(false)`, anything not a regular file or a folder
    // skipped in a listing, links never followed.
    pub trait MetadataExt {
        fn file_attributes(&self) -> u32;
    }
    impl MetadataExt for std::fs::Metadata {
        fn file_attributes(&self) -> u32 {
            if self.file_type().is_symlink() { super::FILE_ATTRIBUTE_REPARSE_POINT } else { 0 }
        }
    }
    // port leg 2: a link is removed with `remove_file` on Unix, whatever it points at.
    pub trait FileTypeExt {
        fn is_symlink_dir(&self) -> bool;
    }
    impl FileTypeExt for std::fs::FileType {
        fn is_symlink_dir(&self) -> bool {
            false
        }
    }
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
            if lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 && !leads_inside(&store, &entry, &child) {
                return Err(FsError::outside());
            }
            let m = fs::metadata(&child).map_err(|e| map_io(Op::List, &e))?;
            if m.is_dir() != want_dir {
                return Err(FsError::type_mismatch());
            }
            // the disk's spelling of the name (another case may have been asked for)
            if lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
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
        let kind = if lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            if !leads_inside(&store, &entry, &p) {
                continue; // a link that leads out of the grant is not listed
            }
            match fs::metadata(&p) { Ok(m) => kind_of(&m), Err(_) => continue }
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
    if m.is_dir() {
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
            let mut rel_here: Vec<String> = at.clone();
            rel_here.push(name.clone());
            let mut rel = entry.rel.clone();
            rel.extend(rel_here.iter().cloned());
            if lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 && !leads_inside(&store, &entry, &p) {
                continue;
            }
            let Ok(m) = fs::metadata(&p) else { continue };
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
    if lm.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 && !leads_inside(&store, &entry, &child) {
        return Err(FsError::outside());
    }
    drop(store);
    remove_entry(&child, &lm, recursive)
}

/// A link is removed alone, never followed (§8: "removes the link alone and nothing behind it").
fn remove_entry(p: &Path, lm: &fs::Metadata, recursive: bool) -> FsResult<()> {
    let attrs = lm.file_attributes();
    if attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        let r = if lm.is_dir() || lm.file_type().is_symlink_dir() { fs::remove_dir(p) } else { fs::remove_file(p) };
        return r.or_else(|_| fs::remove_file(p)).or_else(|_| fs::remove_dir(p)).map_err(|e| map_io(Op::Remove, &e));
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
    if attrs & FILE_ATTRIBUTE_READONLY != 0 {
        // Chrome 158 removes a read-only file (measured)
        let mut perm = lm.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        let _ = fs::set_permissions(p, perm);
    }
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
    if m.is_dir() {
        return Err(FsError::type_mismatch());
    }
    if m.file_attributes() & FILE_ATTRIBUTE_READONLY != 0 {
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
