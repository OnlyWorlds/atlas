//! What a tool in a tab is handed of the open world: its folder as it is on disk at the moment it is
//! asked. `world.json`, the `.json` files under `elements/` and those of `spatial/`'s four folders (the
//! older layout of Maps, Pins, Zones and Markers), and nothing else: no dot file or folder, no `media/`,
//! no `records/`. `world.json` leaves without its `api` block (a linked folder keeps its key there).
//! Nothing here writes, and no path or token is handed on. One picture out of `media/`, by its Map:
//! `map_picture.rs`.

use crate::fsops::{frame, is_link};
use crate::grants::{within, Guard};
use crate::names::is_staging_name;
use serde::de::{Deserializer as _, MapAccess, Visitor};
use serde_json::value::RawValue;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read as _;
use std::path::{Component, Path, PathBuf, Prefix};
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

/// A file larger than this is named as one that could not be read: no element is so large, and a file of
/// many gigabytes, read whole, would end the app and Atlas with it.
const MOST: u64 = 64 << 20;

/// The two folders the elements lie in, in the order the folder format reads them.
const LAYOUTS: [&str; 2] = ["elements", "spatial"];
/// What `spatial/` is read for: the files directly in these four, and nothing else of it.
const SPATIAL: [&str; 4] = ["map", "pin", "zone", "marker"];
/// The world's own folders. A link of one of them never leads into another: so nothing of `records/` or
/// `media/` is handed on under another name, and nothing twice.
const PARTS: [&str; 4] = ["elements", "spatial", "media", "records"];

pub(crate) struct Listed {
    /// From the world's folder, with forward slashes.
    pub path: String,
    pub disk: PathBuf,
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

/// Whether `p`, inside `folder`, lies in one of the world's own folders other than `own`.
fn in_another_part(folder: &Path, p: &Path, own: &str) -> bool {
    p.strip_prefix(folder).ok().and_then(|r| r.components().next()).is_some_and(|c| PARTS.iter().any(|k| *k != own && c.as_os_str().eq_ignore_ascii_case(k)))
}

/// How many links one road may go through.
const MOST_LINKS: usize = 40;

/// Whether a path names another computer, by its words alone; the one `home` lies on is none.
fn on_another_computer(home: &Path, p: &Path) -> bool {
    let host_of = |p: &Path| match p.components().next() {
        Some(Component::Prefix(x)) => match x.kind() {
            Prefix::UNC(host, _) | Prefix::VerbatimUNC(host, _) => Some(host.to_ascii_lowercase()),
            _ => None,
        },
        _ => None,
    };
    let Some(Component::Prefix(to)) = p.components().next() else { return false };
    match to.kind() {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) => host_of(p) != host_of(home),
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => host_of(home).is_none() && is_mapped(letter),
        // a volume by its own name is this computer's; the system's other words may be a road to the network
        Prefix::Verbatim(name) => !name.to_string_lossy().starts_with("Volume{"),
        Prefix::DeviceNS(_) => true,
    }
}

/// Whether a link says where it leads in the system's own words: a root, and neither a drive nor a computer before
/// it. `\Device\Mup\host\share` is a road to another computer, and names none. A link written by hand as `\worlds\x`
/// reads the same, and is ended too.
fn in_the_systems_words(to: &Path) -> bool {
    cfg!(windows) && to.has_root() && !matches!(to.components().next(), Some(Component::Prefix(_)))
}

/// Whether a drive's letter stands for a folder of another computer; asked of Windows alone, not of that computer.
#[cfg(windows)]
fn is_mapped(letter: u8) -> bool {
    const DRIVE_REMOTE: u32 = 4;
    let root = [u16::from(letter), u16::from(b':'), u16::from(b'\\'), 0];
    // SAFETY: the root ends in a zero, and lives until the call returns
    unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) == DRIVE_REMOTE }
}
#[cfg(not(windows))]
fn is_mapped(_letter: u8) -> bool {
    false
}

/// What the link at `p` says; none when no link is there: a cloud drive's own mark on a file is none. Read and not followed.
/// Where the disk refuses the look itself, a link may well be there, and Windows would follow it all the same: `Reached`.
/// Any other answer is none, since a stick's plain file system knows no links and says so in words of its own.
fn link_at(p: &Path) -> Result<Option<PathBuf>, Not> {
    #[cfg(test)]
    tests::looked();
    const HELD: i32 = 32;
    match fs::read_link(p) {
        Ok(to) => Ok(Some(to)),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied || (cfg!(windows) && e.raw_os_error() == Some(HELD)) => Err(Not::Reached),
        Err(_) => Ok(None),
    }
}

/// The first link on a path: what it says, and the path with that put for it; none when no link is on it. A folder
/// above `home` that nobody may look at is no matter: `home` is known by its own place on disk, past every link.
fn past_a_link(home: &Path, p: &Path) -> Result<Option<(PathBuf, PathBuf)>, Not> {
    let mut at = PathBuf::new();
    let mut parts = p.components();
    while let Some(c) = parts.next() {
        at.push(c);
        if matches!(c, Component::Normal(_)) {
            let to = match link_at(&at) {
                Err(_) if at != p && home.starts_with(&at) => None,
                look => look?,
            };
            if let Some(to) = to {
                at.pop();
                let next = at.join(&to).join(parts.as_path());
                return Ok(Some((to, next)));
            }
        }
    }
    Ok(None)
}

/// Why a place is not handed on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Not {
    /// Nothing is there.
    There,
    /// It leads where this answer never goes: out of the folder, to a part kept back, to another computer.
    Allowed,
    /// It is there, or may be, and the disk refuses it now.
    Reached,
}
impl From<std::io::Error> for Not {
    fn from(e: std::io::Error) -> Not {
        // Rust calls a computer or a share that does not answer not found as well: that says nothing of the place itself
        let gone = if cfg!(windows) { matches!(e.raw_os_error(), Some(2 | 3)) } else { e.kind() == std::io::ErrorKind::NotFound };
        if gone { Not::There } else { Not::Reached }
    }
}

/// Where a path leads, asked of Windows.
fn asked(p: &Path) -> Result<PathBuf, Not> {
    #[cfg(test)]
    tests::asked(p);
    Ok(fs::canonicalize(p)?)
}

/// Where `p`, a name in a folder that is known by its own place on disk, leads on this computer, or on the one `home`
/// lies on; or why it does not: nothing is there, it leads to another, or the disk refuses it.
/// Windows connects to the computer a link names as soon as it is asked where the link leads, and may offer it the
/// person's sign-in. So each link of the road is read for its own words first, and one to another computer ends it.
fn leads_to(home: &Path, p: &Path) -> Result<PathBuf, Not> {
    // no link stands before `p` itself, so one look at it tells whether there is a road to walk: a cloud drive marks
    // each of its files as a link is marked, and a road walked for each makes a listing of thousands take seconds
    if link_at(p)?.is_none() {
        return asked(p);
    }
    let mut road = p.to_path_buf();
    for _ in 0..MOST_LINKS {
        let Some((says, next)) = past_a_link(home, &road)? else { return asked(p) };
        if in_the_systems_words(&says) || on_another_computer(home, &next) {
            return Err(Not::Allowed);
        }
        road = next;
    }
    Err(Not::Allowed)
}

/// Where one of the world's own folders is on disk. A link is followed to a place inside the world's folder
/// that is not another of them.
pub(crate) fn part(folder: &Path, own: &str) -> Result<PathBuf, Not> {
    let p = leads_to(folder, &folder.join(own))?;
    let ours = plainly_inside(folder, &p) && p != folder && !in_another_part(folder, &p, own);
    if ours { Ok(p) } else { Err(Not::Allowed) }
}

/// An entry of a folder under `root`, `m` its own metadata: where it is on disk, and what is there. Not allowed: a
/// link that leads out of `root` (one to another computer is not asked where), a link to a place this account may not
/// open (whatever this answer could hold there is listed by itself), and anything of the app's own.
pub(crate) fn inside(w: &World, root: &Path, p: PathBuf, m: fs::Metadata) -> Result<(PathBuf, fs::Metadata), Not> {
    let (disk, m) = if is_link(&m) {
        let past = |why: Not| if why == Not::Reached && matches!(link_at(&p), Ok(Some(_))) { Not::Allowed } else { why };
        let to = leads_to(root, &p).map_err(past)?;
        if !plainly_inside(root, &to) {
            return Err(Not::Allowed);
        }
        let there = fs::metadata(&to).map_err(|e| past(e.into()))?;
        (to, there)
    } else {
        (p, m)
    };
    if w.guard.touches_app(&disk) { Err(Not::Allowed) } else { Ok((disk, m)) }
}

/// Whether the folder `name` of `at` is gone into: under `spatial/` its four alone.
fn goes_into(at: &str, name: &str) -> bool {
    at.split('/').next() != Some("spatial") || (at == "spatial" && SPATIAL.contains(&name))
}

/// Whether a path leads nowhere but to itself, in whatever case the disk spells it.
fn leads_to_itself(p: &Path) -> bool {
    leads_to(p, p).is_ok_and(|to| within(&to, p) && within(p, &to))
}

/// `world.json`'s own metadata; none when it is not a file of this folder. A cloud drive marks the files
/// it keeps as a link is marked (a reparse point) and leads nowhere else with it, so a marked one is asked
/// where it leads, and taken only when that is itself.
fn world_file(world: &Path) -> Option<fs::Metadata> {
    let m = fs::symlink_metadata(world).ok()?;
    let m = if is_link(&m) {
        if !leads_to_itself(world) {
            return None;
        }
        fs::metadata(world).ok()?
    } else {
        m
    };
    m.is_file().then_some(m)
}

/// What a listing gives up to its end, or up to where the disk refuses it: then also true. Windows repeats that
/// refusal at each further asking and never comes to an end, so the first one is the last asked for.
fn until_refused<T>(listing: impl Iterator<Item = std::io::Result<T>>) -> (Vec<T>, bool) {
    let mut out = vec![];
    for one in listing {
        match one {
            Ok(one) => out.push(one),
            Err(_) => return (out, true),
        }
    }
    (out, false)
}

/// What a folder world is made of on disk now.
pub(crate) struct Listing {
    /// Sorted by path.
    pub files: Vec<Listed>,
    /// The folders that are there and could not be listed, or not whole, sorted; each stands for all that lies
    /// under it. So a tool can tell a file that is gone from one nobody could look for.
    unlisted: Vec<String>,
}

/// The files a tool is given, and what of the folder could not be listed at a second try either; `None` when the
/// folder cannot be reached or holds no `world.json`. A link is followed only to what this answer could hold anyway: `elements` and `spatial` to
/// a place inside the world's folder that is none of its other own folders, anything under them to a place
/// inside the same one, `world.json` never. So no link hands on another folder's file, nor one of this
/// folder's own that is left out by name.
pub(crate) fn list(w: &World) -> Option<Listing> {
    let once = list_once(w)?;
    if once.unlisted.is_empty() {
        return Some(once);
    }
    wait();
    list_once(w)
}

fn list_once(w: &World) -> Option<Listing> {
    let folder = fs::canonicalize(&w.folder).ok()?;
    let world = folder.join("world.json");
    let m = world_file(&world)?;
    let mut out = vec![listed("world.json".into(), world, &m)];
    let mut unlisted = std::collections::BTreeSet::new();
    // each folder once, by its place on disk: a link back up the tree would never end
    let mut seen = HashSet::new();
    for layout in LAYOUTS {
        let root = match part(&folder, layout) {
            // a file of that name is no folder of the world's
            Ok(r) if !fs::metadata(&r).is_ok_and(|m| m.is_file()) && seen.insert(r.clone()) => r,
            Err(Not::Reached) => {
                unlisted.insert(layout.to_string());
                continue;
            }
            _ => continue,
        };
        let mut stack = vec![(root.clone(), layout.to_string())];
        while let Some((dir, at)) = stack.pop() {
            let rd = match fs::read_dir(&dir) {
                Ok(rd) => rd,
                Err(e) => {
                    if Not::from(e) == Not::Reached {
                        unlisted.insert(at);
                    }
                    continue;
                }
            };
            // one that broke off is named, and what it gave still counts
            let (entries, refused) = until_refused(rd);
            if refused {
                unlisted.insert(at.clone());
            }
            for de in entries {
                let name = de.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || is_staging_name(&name) || (at == "spatial" && !goes_into(&at, &name)) {
                    continue;
                }
                let own = de.metadata().map_err(Not::from);
                if own.as_ref().is_ok_and(|m| m.is_file()) && !name.ends_with(".json") {
                    continue;
                }
                let (disk, m) = match own.and_then(|m| inside(w, &root, de.path(), m)) {
                    Ok(there) => there,
                    // there, and nobody can look at it: a file or a folder of this one's is missing
                    Err(Not::Reached) => {
                        unlisted.insert(at.clone());
                        continue;
                    }
                    Err(_) => continue,
                };
                let path = format!("{at}/{name}");
                if m.is_dir() {
                    if goes_into(&at, &name) && seen.insert(disk.clone()) {
                        stack.push((disk, path));
                    }
                } else if m.is_file() && name.ends_with(".json") && at != "spatial" {
                    out.push(listed(path, disk, &m));
                }
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Some(Listing { files: out, unlisted: unlisted.into_iter().collect() })
}

/// Made from the listing alone: each file's path, size and last-changed time, and the folders that could not be
/// listed: one of those that is deleted later leaves the same files, and is another answer.
fn stamp(of: &Listing) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for f in &of.files {
        (&f.path, f.size, f.changed).hash(&mut h);
    }
    for folder in &of.unlisted {
        ("unlisted", folder).hash(&mut h);
    }
    format!("{:016x}-{}", h.finish(), of.files.len())
}

pub(crate) enum Read {
    Bytes(Vec<u8>),
    /// Not there any more since the listing.
    Left,
    /// There, and another program holds it (or the disk refuses it).
    Held,
    TooLarge,
}

/// The whole file, never more than `most` of it: one that is larger, or grows past it meanwhile, is refused.
fn bytes_of(p: &Path, most: u64) -> std::io::Result<Vec<u8>> {
    let too_large = || std::io::Error::from(std::io::ErrorKind::FileTooLarge);
    let f = fs::File::open(p)?;
    let len = f.metadata()?.len();
    if len > most {
        return Err(too_large());
    }
    let mut b = Vec::with_capacity(len as usize);
    f.take(most + 1).read_to_end(&mut b)?;
    if b.len() as u64 > most { Err(too_large()) } else { Ok(b) }
}

pub(crate) fn read(p: &Path) -> Read {
    read_up_to(p, MOST)
}
fn read_up_to(p: &Path, most: u64) -> Read {
    match bytes_of(p, most) {
        Ok(b) => Read::Bytes(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Read::Left,
        Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => Read::TooLarge,
        Err(_) => Read::Held,
    }
}

/// The wait before a file is read once more.
fn wait() {
    std::thread::sleep(AGAIN_AFTER);
    #[cfg(test)]
    tests::waited();
}

/// A file read, and read once more after the wait when it was empty, held or just replaced.
pub(crate) fn settled(p: &Path) -> Read {
    settled_up_to(p, MOST)
}
pub(crate) fn settled_up_to(p: &Path, most: u64) -> Read {
    match read_up_to(p, most) {
        Read::Bytes(b) if !b.is_empty() => Read::Bytes(b),
        Read::TooLarge => Read::TooLarge,
        _ => {
            wait();
            read_up_to(p, most)
        }
    }
}

/// How deep `world.json` may be nested, and an element's file; the second is the SDK's own bound.
const WORLD_DEEPEST: usize = 128;
const ELEMENT_DEEPEST: usize = 200;

/// Whether a JSON text opens more than `most` objects and lists inside one another.
fn deeper_than(text: &str, most: usize) -> bool {
    let (mut depth, mut in_string, mut escaped) = (0usize, false, false);
    for b in text.bytes() {
        match b {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => in_string = !in_string,
            _ if in_string => {}
            b'[' | b'{' => {
                depth += 1;
                if depth > most {
                    return true;
                }
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    false
}

struct Fields<F>(F);
impl<'de, F: FnMut(&'de str, &'de str)> Visitor<'de> for Fields<F> {
    type Value = ();
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("a JSON object")
    }
    fn visit_map<A: MapAccess<'de>>(mut self, mut map: A) -> Result<(), A::Error> {
        while let Some((name, value)) = map.next_entry::<&'de RawValue, &'de RawValue>()? {
            (self.0)(name.get(), value.get());
        }
        Ok(())
    }
}

/// Each field of a file's JSON object, its name and its value as their own text, in their order; a byte order
/// mark before it is passed over. `None`: no JSON object, or nested deeper than `deepest`. Nothing of it is
/// built, whatever it holds: a built value takes up to 64 times its text (`[[[...]]]`), and the folder may be a
/// stranger's. Half of a surrogate pair in a text (`"\ud83c"`, an emoji cut in two) is taken, as the SDK's reader
/// takes it. A number past a double's range is taken too, where that reader refuses the file: no harm here, since
/// what a tool is served is that reader's word.
fn fields<'a>(bytes: &'a [u8], deepest: usize, each: impl FnMut(&'a str, &'a str)) -> Option<()> {
    let text = std::str::from_utf8(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).ok()?;
    if deeper_than(text, deepest) {
        return None;
    }
    let mut json = serde_json::Deserializer::from_str(text);
    json.deserialize_map(Fields(each)).ok()?;
    json.end().ok()
}

/// The string a JSON text is; none when it is anything else.
fn string(json: &str) -> Option<String> {
    serde_json::from_str(json).ok()
}

/// These fields of a file's JSON object, each when it is a string. Of two fields of one name the last holds, as in
/// `JSON.parse`.
pub(crate) fn strings_of<const N: usize>(bytes: &[u8], names: [&str; N]) -> Option<[Option<String>; N]> {
    let mut out = std::array::from_fn(|_| None);
    fields(bytes, ELEMENT_DEEPEST, |name, value| {
        let name = string(name);
        if let Some(i) = names.iter().position(|n| name.as_deref() == Some(*n)) {
            out[i] = string(value);
        }
    })?;
    Some(out)
}

/// `world.json` as it leaves the shell: its byte order mark and its `api` block taken off, however that name is
/// written, and every other field as it stands. `None`: no JSON object, or nested past 128 levels.
fn without_api(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(bytes.len() + 2);
    out.push(b'{');
    fields(bytes, WORLD_DEEPEST, |name, value| {
        if string(name).as_deref() != Some("api") {
            if out.len() > 1 {
                out.push(b',');
            }
            for part in [name, ":", value] {
                out.extend_from_slice(part.as_bytes());
            }
        }
    })?;
    out.push(b'}');
    Some(out)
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

/// `tool_world`'s answer, framed as `fs_read` frames its own: a header of JSON, then the bytes the
/// header's offsets name. A file another program holds is named with no bytes, so the tool can count it; a folder
/// that could not be listed is named in `unlisted`, which is there only then.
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
    let Some(listing) = list(w) else { return only("gone") };
    // before the first byte is read: a save that lands during the read leaves an older stamp here, so
    // the next look finds another
    let stamp = stamp(&listing);
    at(Moment::Listed);
    let mut pack = Pack::default();
    let mut again = vec![];
    for f in &listing.files {
        if f.path == "world.json" {
            let clean = match settled(&f.disk) {
                Read::Bytes(b) => without_api(&b),
                Read::Left => return only("gone"),
                Read::Held | Read::TooLarge => None,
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
        wait();
    }
    for f in again {
        match read(&f.disk) {
            Read::Bytes(b) if !b.is_empty() => pack.put(&f.path, &b),
            Read::Held | Read::TooLarge => pack.heads.push(json!({ "path": f.path, "unreadable": true })),
            _ => {}
        }
    }
    let mut head = json!({ "state": "open", "world": w.world, "name": w.name, "stamp": stamp, "files": pack.heads });
    if !listing.unlisted.is_empty() {
        head["unlisted"] = json!(listing.unlisted);
    }
    frame(&serde_json::to_vec(&head).unwrap(), &pack.body)
}

/// `tool_stamp`'s answer: the same states, and no file.
pub fn stamp_of(place: &Place) -> Value {
    let w = match place {
        Place::None => return json!({ "state": "none" }),
        Place::Gone => return json!({ "state": "gone" }),
        Place::At(w) => w,
    };
    let Some(listing) = list(w) else { return json!({ "state": "gone" }) };
    match listing.files.iter().find(|f| f.path == "world.json").map(|f| settled(&f.disk)) {
        Some(Read::Bytes(b)) if without_api(&b).is_some() => json!({ "state": "open", "world": w.world, "stamp": stamp(&listing) }),
        Some(Read::Left) | None => json!({ "state": "gone" }),
        _ => json!({ "state": "unreadable" }),
    }
}

#[cfg(test)]
#[path = "folder_world_tests.rs"]
pub(crate) mod tests;
