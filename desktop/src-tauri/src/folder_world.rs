//! What a tool in a tab is handed of the open world: its folder as it is on disk at the moment it is
//! asked. `world.json` and the `.json` files under `elements/`, and nothing else: no dot file or
//! folder, no `media/`, no `records/`, no `spatial/`. `world.json` leaves without its `api` block (a
//! linked folder keeps its key there). Nothing here writes, and no path or token is handed on.

use crate::fsops::{frame, is_link};
use crate::grants::{within, Guard};
use crate::names::is_staging_name;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

/// The open world, as the shell knows it before its folder is read.
pub enum Place {
    /// No folder world is open.
    None,
    /// One is, and its folder cannot be reached.
    Gone,
    At(World),
}

pub struct World {
    /// A value of the shell's own for the open entry, never a path.
    pub world: String,
    /// Atlas's name for it, only shown.
    pub name: String,
    pub folder: PathBuf,
    pub guard: Guard,
}

/// A new element's file is empty for a moment, and one being replaced can be held for one: each such
/// file is read once more after this.
const AGAIN_AFTER: Duration = Duration::from_millis(100);

struct Listed {
    /// From the world's folder, with forward slashes.
    path: String,
    disk: PathBuf,
    size: u64,
    changed: u128,
}

fn listed(path: String, disk: PathBuf, m: &fs::Metadata) -> Listed {
    let changed = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
    Listed { path, disk, size: m.len(), changed }
}

/// Whether `p` lies in `root` with no dot file or folder on the way.
fn plainly_inside(root: &Path, p: &Path) -> bool {
    within(root, p) && p.components().skip(root.components().count()).all(|c| matches!(c, Component::Normal(n) if !n.to_string_lossy().starts_with('.')))
}

/// The files a tool is given, sorted by path; `None` when the folder cannot be reached or holds no
/// `world.json`. A link is followed only to what this answer could hold anyway: `elements` to a place
/// inside the world's folder, anything under it to a place inside `elements`, `world.json` never. So
/// no link hands on another folder's file, nor one of this folder's own that is left out by name.
fn list(w: &World) -> Option<Vec<Listed>> {
    let folder = fs::canonicalize(&w.folder).ok()?;
    let world = folder.join("world.json");
    let m = fs::symlink_metadata(&world).ok()?;
    if is_link(&m) || !m.is_file() {
        return None;
    }
    let mut out = vec![listed("world.json".into(), world, &m)];
    let Some(elements) = fs::canonicalize(folder.join("elements")).ok().filter(|e| plainly_inside(&folder, e) && *e != folder) else { return Some(out) };
    // each folder once, by its place on disk: a link back up the tree would never end
    let mut seen = HashSet::from([elements.clone()]);
    let mut stack = vec![(elements.clone(), "elements".to_string())];
    while let Some((dir, at)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for de in rd.flatten() {
            let name = de.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || is_staging_name(&name) {
                continue;
            }
            let mut disk = de.path();
            let Ok(mut m) = de.metadata() else { continue };
            if is_link(&m) {
                let Some(to) = fs::canonicalize(&disk).ok().filter(|to| plainly_inside(&elements, to)) else { continue };
                let Ok(there) = fs::metadata(&to) else { continue };
                (disk, m) = (to, there);
            }
            if w.guard.touches_app(&disk) {
                continue;
            }
            let path = format!("{at}/{name}");
            if m.is_dir() {
                if seen.insert(disk.clone()) {
                    stack.push((disk, path));
                }
            } else if m.is_file() && name.ends_with(".json") {
                out.push(listed(path, disk, &m));
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Some(out)
}

/// Made from the listing alone: each file's path, size and last-changed time.
fn stamp(files: &[Listed]) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for f in files {
        (&f.path, f.size, f.changed).hash(&mut h);
    }
    format!("{:016x}-{}", h.finish(), files.len())
}

enum Read {
    Bytes(Vec<u8>),
    /// Not there any more since the listing.
    Left,
    /// There, and another program holds it (or the disk refuses it).
    Held,
}

fn read(p: &Path) -> Read {
    match fs::read(p) {
        Ok(b) => Read::Bytes(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Read::Left,
        Err(_) => Read::Held,
    }
}

/// A file read, and read once more after the wait when it was empty, held or just replaced.
fn settled(p: &Path) -> Read {
    match read(p) {
        Read::Bytes(b) if !b.is_empty() => Read::Bytes(b),
        _ => {
            std::thread::sleep(AGAIN_AFTER);
            read(p)
        }
    }
}

/// `world.json` as it leaves the shell: its byte order mark and its `api` block taken off. `None`: no
/// JSON object, or nested past the 128 levels the shell's reader takes.
fn without_api(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut v: Value = serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).ok()?;
    v.as_object_mut()?.remove("api");
    serde_json::to_vec(&v).ok()
}

/// The answer being packed: each file's place in `body` by its path.
#[derive(Default)]
struct Pack {
    heads: Vec<Value>,
    body: Vec<u8>,
}
impl Pack {
    fn put(&mut self, path: &str, bytes: &[u8]) {
        self.heads.push(json!({ "path": path, "offset": self.body.len(), "len": bytes.len() }));
        self.body.extend_from_slice(bytes);
    }
}

/// `tool_world`'s answer, framed as `fs_tree` frames its own: a header of JSON, then the bytes the
/// header's offsets name. A file another program holds is named with no bytes, so the tool can count it.
pub fn answer(place: &Place) -> Vec<u8> {
    answer_with(place, |_| {})
}

/// The two moments of an answer a test changes the folder at.
#[derive(PartialEq)]
enum Moment {
    /// Listed, nothing read yet.
    Listed,
    /// Read once, before the wait for the files that were empty or held.
    ReadOnce,
}

fn answer_with(place: &Place, mut at: impl FnMut(Moment)) -> Vec<u8> {
    let only = |state: &str| frame(&serde_json::to_vec(&json!({ "state": state })).unwrap(), &[]);
    let w = match place {
        Place::None => return only("none"),
        Place::Gone => return only("gone"),
        Place::At(w) => w,
    };
    let Some(files) = list(w) else { return only("gone") };
    // before the first byte is read: a save that lands during the read leaves an older stamp here, so
    // the next look finds another
    let stamp = stamp(&files);
    at(Moment::Listed);
    let mut pack = Pack::default();
    let mut again = vec![];
    for f in &files {
        if f.path == "world.json" {
            let clean = match settled(&f.disk) {
                Read::Bytes(b) => without_api(&b),
                Read::Left => return only("gone"),
                Read::Held => None,
            };
            let Some(clean) = clean else { return only("unreadable") };
            pack.put(&f.path, &clean);
            continue;
        }
        match read(&f.disk) {
            Read::Bytes(b) if !b.is_empty() => pack.put(&f.path, &b),
            _ => again.push(f),
        }
    }
    at(Moment::ReadOnce);
    if !again.is_empty() {
        std::thread::sleep(AGAIN_AFTER);
    }
    for f in again {
        match read(&f.disk) {
            Read::Bytes(b) if !b.is_empty() => pack.put(&f.path, &b),
            Read::Held => pack.heads.push(json!({ "path": f.path, "unreadable": true })),
            _ => {}
        }
    }
    let head = json!({ "state": "open", "world": w.world, "name": w.name, "stamp": stamp, "files": pack.heads });
    frame(&serde_json::to_vec(&head).unwrap(), &pack.body)
}

/// `tool_stamp`'s answer: the same states, and no file.
pub fn stamp_of(place: &Place) -> Value {
    let w = match place {
        Place::None => return json!({ "state": "none" }),
        Place::Gone => return json!({ "state": "gone" }),
        Place::At(w) => w,
    };
    let Some(files) = list(w) else { return json!({ "state": "gone" }) };
    match files.iter().find(|f| f.path == "world.json").map(|f| settled(&f.disk)) {
        Some(Read::Bytes(b)) if without_api(&b).is_some() => json!({ "state": "open", "world": w.world, "stamp": stamp(&files) }),
        Some(Read::Left) | None => json!({ "state": "gone" }),
        _ => json!({ "state": "unreadable" }),
    }
}

#[cfg(test)]
#[path = "folder_world_tests.rs"]
mod tests;
