//! Where a road in a folder leads, found out without asking another computer. Windows connects to the computer a link
//! names as soon as it is asked where the link leads, and may offer it the person's sign-in; and a folder may be a
//! stranger's, with any link in it. So Windows is never given a path with a link on it. A road is opened whole, with
//! Windows told to stop at the first link; that link's own data are read here, the next road is made of them by the
//! rules below, and it is opened the same way, until one opens or leads to another computer.
//!
//! There is one reader, and the road it walked is the answer. Nobody may put the path that was asked for back in its
//! place, not for a last look nor for the words of an error: Windows would read its links by rules of its own (a `..`
//! behind a junction, a name that ends in a dot), and where the two differ a folder that lies still leads it to the
//! computer this reader never saw. Where our reading differs from Windows' own, the place handed on is a real one all
//! the same, with no link on its road, and whoever asked still weighs whether it lies in the world.
//!
//! The folder itself is the person's choice, on a network drive too: the computer it lies on is no other.

use crate::errors::is_away;
use crate::grants::disk;
use std::fs;
use std::io;
use std::path::{Path, PathBuf, MAIN_SEPARATOR_STR};

/// Why a road is not followed to its end. Nobody but the disk the folder lies on was asked.
#[derive(Debug)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) enum Stopped {
    /// It leads to another computer, or through more links than Windows follows.
    Elsewhere,
    /// The disk refuses it, or is away; or something is on the road that stops Windows as a link does, and nobody can read it.
    Unread(io::Error),
    /// Nothing is there. `road` is the way as it was walked, with no link on it but what a
    /// share's own server follows by itself: what is to be made there is made by
    /// this road (`to_be`), never by the path that was asked for.
    Missing { road: PathBuf, why: io::Error },
}

fn is_missing(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::NotFound && !is_away(e)
}

fn stopped(road: &Path, why: io::Error) -> Stopped {
    if is_missing(&why) { Stopped::Missing { road: road.into(), why } } else { Stopped::Unread(why) }
}

/// Where a thing that is not there yet is to lie: the deepest part of its walked road that is there, the rest as named.
pub(crate) fn to_be(road: &Path) -> io::Result<PathBuf> {
    match place(road) {
        Err(e) if is_missing(&e) => {
            let (Some(over), Some(name)) = (road.parent(), road.file_name()) else { return Err(e) };
            // to the letter: `join` would read a name that holds a `:` or a `/`
            let mut there = to_be(over)?.into_os_string();
            if !there.to_string_lossy().ends_with(MAIN_SEPARATOR_STR) {
                there.push(MAIN_SEPARATOR_STR);
            }
            there.push(name);
            Ok(there.into())
        }
        said => said,
    }
}

#[cfg(windows)]
pub(crate) use on_windows::{chosen, is_a_link, place, road};
#[cfg(not(windows))]
pub(crate) use elsewhere::{chosen, is_a_link, place, road};

/// Off Windows a link names no computer: another one's folder is a mounted folder like any other, and the system is
/// asked outright.
#[cfg(not(windows))]
mod elsewhere {
    use super::*;
    pub(crate) fn road(_home: &Path, p: &Path) -> Result<PathBuf, Stopped> {
        place(p).map_err(|e| stopped(p, e))
    }
    pub(crate) fn chosen(folder: &Path) -> Result<PathBuf, Stopped> {
        road(folder, folder)
    }
    pub(crate) fn place(p: &Path) -> io::Result<PathBuf> {
        fs::canonicalize(disk(p))
    }
    pub(crate) fn is_a_link(p: &Path) -> bool {
        fs::read_link(p).is_ok()
    }
}

#[cfg(windows)]
mod on_windows {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
    use windows_sys::Wdk::Storage::FileSystem::{NtCreateFile, FILE_OPEN, FILE_OPEN_FOR_BACKUP_INTENT, FILE_SYNCHRONOUS_IO_NONALERT};
    use windows_sys::Win32::Foundation::{RtlNtStatusToDosError, STATUS_INVALID_DEVICE_REQUEST, STATUS_INVALID_PARAMETER, STATUS_NOT_SUPPORTED, STATUS_REPARSE_POINT_ENCOUNTERED, STATUS_STOPPED_ON_SYMLINK, UNICODE_STRING};
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetFinalPathNameByHandleW, QueryDosDeviceW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, SYNCHRONIZE};
    use windows_sys::Win32::System::IO::DeviceIoControl;

    /// How many links one road may go through: as many as Windows follows.
    const MOST_LINKS: usize = 63;

    /// Where `p`, any road from `home` on, leads on this computer, or on the one `home` lies on. `home` is looked at as
    /// all the rest is: a folder that was granted may have been replaced by a link since.
    pub(crate) fn road(home: &Path, p: &Path) -> Result<PathBuf, Stopped> {
        let mut at = disk(p).to_path_buf();
        for _ in 0..=MOST_LINKS {
            let why = match whole(&at) {
                Ok(there) => return Ok(there),
                Err(Halt::Said(e)) => return Err(stopped(&at, e)),
                Err(why) => why,
            };
            let (Some(from), Some(way)) = (Way::of(home), Way::of(&at)) else { return Err(Stopped::Unread(io::ErrorKind::InvalidInput.into())) };
            match (past_a_link(&from, &way)?, why) {
                (Some(next), _) => at = next.path(),
                // looked at name by name, and no link is on it
                (None, Halt::Unable) => return place(&at).map_err(|e| stopped(&at, e)),
                // Windows met one, and nobody can say what it is
                (None, _) => return Err(Stopped::Unread(halted())),
            }
        }
        Err(Stopped::Elsewhere)
    }

    /// Where a folder the person chose lies, named as people name it (`C:\...`, `\\server\share\...`) or as the disk does.
    /// It is walked as any road is, since a link may have been put in its place. A letter the person gave to another
    /// computer's folder is theirs, and it alone is asked about: a drive's root is no link.
    pub(crate) fn chosen(folder: &Path) -> Result<PathBuf, Stopped> {
        let unread = |e: io::Error| Stopped::Unread(e);
        // by its words alone; what is in the system's words already stays as it is
        let named: Vec<u16> = std::path::absolute(folder).map_err(unread)?.as_os_str().encode_wide().collect();
        let words = match named.as_slice() {
            w if w.starts_with(&wide(r"\\?\")) => w[4..].to_vec(),
            w if w.starts_with(&wide(r"\\.\")) => vec![],
            w if w.starts_with(&wide(r"\\")) => [wide(r"UNC\").as_slice(), &w[2..]].concat(),
            w => w.to_vec(),
        };
        let mut way = Way::told(&words).ok_or_else(|| unread(io::ErrorKind::InvalidInput.into()))?;
        if matches!(way.root, Root::Letter(l) if is_mapped(l)) {
            let drive = fs::canonicalize(disk(&way.up_to(0).path())).map_err(unread)?;
            let mut there = Way::of(&drive).ok_or_else(|| unread(io::ErrorKind::InvalidInput.into()))?;
            there.names.append(&mut way.names);
            way = there;
        }
        let p = way.path();
        road(&p, &p)
    }

    /// Where a road with no link on it lies. A Windows that can't be told to stop at links is asked outright: this road
    /// was walked, so there is nothing on it to follow.
    pub(crate) fn place(road: &Path) -> io::Result<PathBuf> {
        match whole(disk(road)) {
            Ok(there) => Ok(there),
            Err(Halt::Said(e)) => Err(e),
            Err(Halt::Link) => Err(halted()),
            Err(Halt::Unable) => {
                #[cfg(test)]
                tests::asked(road);
                fs::canonicalize(road)
            }
        }
    }

    /// Whether a link is at `p` itself, read and not followed.
    pub(crate) fn is_a_link(p: &Path) -> bool {
        matches!(link_at(p), Ok(Some(_)))
    }

    /// "The object name contained a link", in Windows' own number for it.
    fn halted() -> io::Error {
        io::Error::from_raw_os_error(4395)
    }

    // ---- a road, as this module reads it ----

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }
    fn is(a: &[u16], b: &[u16]) -> bool {
        let low = |c: &u16| u8::try_from(*c).map_or(*c, |c| u16::from(c.to_ascii_lowercase()));
        a.iter().map(low).eq(b.iter().map(low))
    }
    const SLASH: u16 = b'\\' as u16;
    const DOT: u16 = b'.' as u16;

    #[derive(Clone, PartialEq)]
    enum Root {
        Letter(u16),
        /// Another computer's, or the one the folder lies on: its name, and the share's.
        Share(Vec<u16>, Vec<u16>),
        /// A volume of this computer by its own name.
        Volume(Vec<u16>),
    }
    impl Root {
        /// Whether it lies on another computer than `home`. For a folder on a share a drive's letter is one too: said
        /// there, it is the server's own (`served`), or this computer's, which is another.
        fn is_another(&self, home: &Root) -> bool {
            match (self, home) {
                (Root::Share(host, _), Root::Share(ours, _)) => !is(host, ours),
                (Root::Share(..), _) | (_, Root::Share(..)) => true,
                (Root::Letter(l), _) => is_mapped(*l),
                (Root::Volume(_), _) => false,
            }
        }
    }

    /// A root, and the names from it on to the letter: a dot or a space at a name's end, a `/` in it, are the name's.
    #[derive(Clone)]
    struct Way {
        root: Root,
        names: Vec<Vec<u16>>,
    }
    impl Way {
        fn of(verbatim: &Path) -> Option<Way> {
            let p: Vec<u16> = verbatim.as_os_str().encode_wide().collect();
            Way::told(p.strip_prefix(wide(r"\\?\").as_slice())?)
        }
        /// By the system's own words for a place (what stands after `\??\`). None: a road to who knows where.
        fn told(words: &[u16]) -> Option<Way> {
            let mut parts = words.split(|c| *c == SLASH);
            let root = match parts.next()? {
                [letter, colon] if *colon == u16::from(b':') && u8::try_from(*letter).is_ok_and(|l| l.is_ascii_alphabetic()) => Root::Letter(*letter & !0x20),
                unc if is(unc, &wide("UNC")) => {
                    let mut named = || parts.next().filter(|n| !n.is_empty()).map(<[u16]>::to_vec);
                    Root::Share(named()?, named()?)
                }
                volume if volume.len() > 7 && is(&volume[..7], &wide("Volume{")) => Root::Volume(volume.to_vec()),
                _ => return None,
            };
            let mut way = Way { root, names: vec![] };
            parts.for_each(|name| way.go(name));
            Some(way)
        }
        fn go(&mut self, name: &[u16]) {
            match name {
                [] | [DOT] => {}
                [DOT, DOT] => drop(self.names.pop()),
                name => self.names.push(name.to_vec()),
            }
        }
        fn up_to(&self, n: usize) -> Way {
            Way { root: self.root.clone(), names: self.names[..n].to_vec() }
        }
        fn path(&self) -> PathBuf {
            let mut p = wide(r"\\?\");
            match &self.root {
                Root::Letter(l) => p.extend([*l, u16::from(b':')]),
                Root::Share(host, share) => p.extend([wide(r"UNC\"), host.clone(), vec![SLASH], share.clone()].concat()),
                Root::Volume(name) => p.extend(name),
            }
            for name in &self.names {
                p.push(SLASH);
                p.extend(name);
            }
            if self.names.is_empty() && !matches!(self.root, Root::Share(..)) {
                p.push(SLASH);
            }
            OsString::from_wide(&p).into()
        }
    }

    /// What a link says, in its own words.
    enum Says {
        /// From the folder the link lies in.
        FromHere(Vec<u16>),
        /// From the root of the drive the link lies on.
        FromRoot(Vec<u16>),
        /// Whole, in the system's words for a place.
        Whole(Vec<u16>),
        /// In other words of the system's: `\Device\Mup\host\share` is a road to another computer, and names none.
        Unknown,
    }

    /// The road with what its first link says put for it, the names behind that link kept. None when no link is on it;
    /// `Elsewhere` when the link leads to another computer than `home` lies on.
    fn past_a_link(home: &Way, way: &Way) -> Result<Option<Way>, Stopped> {
        let led = |next: Option<Way>, rest: &[Vec<u16>]| match next {
            Some(mut next) if !next.root.is_another(&home.root) => {
                next.names.extend_from_slice(rest);
                Ok(Some(next))
            }
            _ => Err(Stopped::Elsewhere),
        };
        // a letter may itself stand for a folder (`subst`)
        if let Some(folder) = stands_for(&way.root) {
            return led(Way::told(&folder), &way.names);
        }
        for n in 1..=way.names.len() {
            // a stream's name on a link (`f:s`) is looked at as no link, and followed when it is opened. No file's own
            // name can hold a `:`
            if way.names[n - 1].contains(&u16::from(b':')) {
                return Err(Stopped::Unread(halted()));
            }
            // a folder above `home` that nobody may look at is no matter by itself: a link there stops the opening
            let above_home = way.root == home.root && n < home.names.len() && way.names[..n] == home.names[..n];
            let at = way.up_to(n).path();
            let says = match link_at(&at) {
                Err(_) if above_home => None,
                look => look?,
            };
            let from = |mut start: Way, words: Vec<u16>| {
                words.split(|c| *c == SLASH).for_each(|name| start.go(name));
                Some(start)
            };
            let next = match says {
                None => continue,
                Some(Says::FromHere(words)) => from(way.up_to(n - 1), words),
                Some(Says::FromRoot(words)) => from(way.up_to(0), words),
                Some(Says::Whole(words)) => Way::told(&words).filter(|to| !to.root.is_another(&home.root)).or_else(|| served(way, &at)),
                Some(Says::Unknown) => None,
            };
            return led(next, &way.names[n..]);
        }
        Ok(None)
    }

    /// Where a junction on a share leads: it names the server's own drive, which nobody can look at from here, and the
    /// server follows it by itself. Opened as any road is, so a link of any other kind there still stops it.
    fn served(way: &Way, at: &Path) -> Option<Way> {
        if !matches!(way.root, Root::Share(..)) {
            return None;
        }
        whole(at).ok().and_then(|there| Way::of(&there))
    }

    // ---- what Windows is asked, and never about a path with a link on it ----

    /// The link at `p`; none when no link is there. A cloud drive's own mark on a file is none, and nor is any answer of
    /// a disk that knows no links and says so in words of its own. Where the disk refuses the look itself, a link may well
    /// be there: `Unread`.
    fn link_at(p: &Path) -> Result<Option<Says>, Stopped> {
        #[cfg(test)]
        tests::looked(p);
        const FSCTL_GET_REPARSE_POINT: u32 = 0x0009_00A8;
        const HELD: i32 = 32;
        let none = |e: io::Error| if e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(HELD) { Err(Stopped::Unread(e)) } else { Ok(None) };
        let link = match fs::OpenOptions::new().access_mode(0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT).open(disk(p)) {
            Ok(link) => link,
            Err(e) => return none(e),
        };
        // the most a link's data may be
        let (mut data, mut n) = (vec![0u8; 16 << 10], 0u32);
        // SAFETY: the handle is open and the buffer is as long as is said, both until the call returns
        let read = unsafe { DeviceIoControl(link.as_raw_handle(), FSCTL_GET_REPARSE_POINT, std::ptr::null(), 0, data.as_mut_ptr().cast(), data.len() as u32, &mut n, std::ptr::null_mut()) };
        if read == 0 {
            return none(io::Error::last_os_error());
        }
        data.truncate(n as usize);
        Ok(says(&data))
    }

    /// A link's data, read. None: no link, but a mark of another kind.
    fn says(data: &[u8]) -> Option<Says> {
        const SYMLINK: u32 = 0xA000_000C;
        const JUNCTION: u32 = 0xA000_0003;
        const RELATIVE: u32 = 1;
        let two = |at: usize| data.get(at..at + 2).map(|b| usize::from(u16::from_le_bytes([b[0], b[1]])));
        let four = |at: usize| data.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        let tag = four(0)?;
        // the tag, two lengths; where its two names lie; a symbolic link's marks; the names
        let (names, relative) = match tag {
            SYMLINK => (20, four(16).is_some_and(|marks| marks & RELATIVE != 0)),
            JUNCTION => (16, false),
            _ => return None,
        };
        let words = two(8).zip(two(10)).and_then(|(from, long)| data.get(names + from..names + from + long));
        let Some(words) = words else { return Some(Says::Unknown) };
        let words: Vec<u16> = words.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        Some(match (relative, words.strip_prefix(wide(r"\??\").as_slice())) {
            (true, _) if words.first() == Some(&SLASH) => Says::FromRoot(words),
            (true, _) => Says::FromHere(words),
            (false, Some(place)) => Says::Whole(place.to_vec()),
            (false, None) => Says::Unknown,
        })
    }

    /// Whether a drive's letter stands for a folder of another computer; asked of Windows alone, not of that computer.
    fn is_mapped(letter: u16) -> bool {
        const DRIVE_REMOTE: u32 = 4;
        let root = [letter, u16::from(b':'), SLASH, 0];
        // SAFETY: the root ends in a zero, and lives until the call returns
        unsafe { GetDriveTypeW(root.as_ptr()) == DRIVE_REMOTE }
    }

    /// The system's own name for a letter or a volume.
    fn device(name: &[u16]) -> Option<Vec<u16>> {
        let (name, mut said) = ([name, &[0]].concat(), vec![0u16; 4096]);
        // SAFETY: the name ends in a zero, and the buffer is as long as is said
        let n = unsafe { QueryDosDeviceW(name.as_ptr(), said.as_mut_ptr(), said.len() as u32) };
        if n == 0 {
            return None;
        }
        said.split(|c| *c == 0).next().map(<[u16]>::to_vec)
    }

    /// The folder a letter stands for; none for a letter that is a drive's.
    fn stands_for(root: &Root) -> Option<Vec<u16>> {
        let Root::Letter(l) = root else { return None };
        device(&[*l, u16::from(b':')])?.strip_prefix(wide(r"\??\").as_slice()).map(<[u16]>::to_vec)
    }

    enum Halt {
        /// At the first link, whatever it is.
        Link,
        /// This Windows can't be told to stop at links, or not on this disk.
        Unable,
        /// No link is before the place this is said of.
        Said(io::Error),
    }

    /// Where `p` is on disk, when no link of any kind is on it: the whole path is opened in one, and Windows stops at
    /// the first link it meets, whoever put it there and however short a time ago. It costs what asking costs.
    fn whole(p: &Path) -> Result<PathBuf, Halt> {
        const CASE_INSENSITIVE: u32 = 0x40;
        const DONT_REPARSE: u32 = 0x1000;
        #[cfg(test)]
        if tests::opened(p) {
            return Err(Halt::Unable);
        }
        // the path in the system's own words. A share's road there (`\??\UNC`), and a volume's by its own name, are
        // more than a name, and would stop it themselves
        let p: Vec<u16> = p.as_os_str().encode_wide().collect();
        let Some(rest) = p.strip_prefix(wide(r"\\?\").as_slice()) else { return Err(Halt::Unable) };
        let first = rest.iter().position(|c| *c == SLASH).unwrap_or(rest.len());
        let mut name = if is(&rest[..first], &wide("UNC")) {
            [wide(r"\Device\Mup").as_slice(), &rest[first..]].concat()
        } else if first > 7 && is(&rest[..7], &wide("Volume{")) {
            let Some(volume) = device(&rest[..first]) else { return Err(Halt::Said(io::Error::last_os_error())) };
            [volume.as_slice(), &rest[first..]].concat()
        } else {
            [wide(r"\??\").as_slice(), rest].concat()
        };
        let Ok(bytes) = u16::try_from(name.len() * 2) else { return Err(Halt::Said(io::ErrorKind::InvalidFilename.into())) };
        let said = UNICODE_STRING { Length: bytes, MaximumLength: bytes, Buffer: name.as_mut_ptr() };
        let what = OBJECT_ATTRIBUTES {
            Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: std::ptr::null_mut(),
            ObjectName: &said,
            Attributes: CASE_INSENSITIVE | DONT_REPARSE,
            SecurityDescriptor: std::ptr::null(),
            SecurityQualityOfService: std::ptr::null(),
        };
        // SAFETY: plain data, filled by the call
        let (mut handle, mut done) = (std::ptr::null_mut(), unsafe { std::mem::zeroed() });
        // opened as `fs::canonicalize` opens it (to be asked about and no more, shared with everyone), but for the links
        // SAFETY: the name and all that points to it live until the call returns
        let status = unsafe {
            NtCreateFile(&mut handle, FILE_READ_ATTRIBUTES | SYNCHRONIZE, &what, &mut done, std::ptr::null(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, FILE_OPEN, FILE_OPEN_FOR_BACKUP_INTENT | FILE_SYNCHRONOUS_IO_NONALERT, std::ptr::null(), 0)
        };
        match status {
            0 => {}
            STATUS_REPARSE_POINT_ENCOUNTERED | STATUS_STOPPED_ON_SYMLINK => return Err(Halt::Link),
            STATUS_INVALID_PARAMETER | STATUS_NOT_SUPPORTED | STATUS_INVALID_DEVICE_REQUEST => return Err(Halt::Unable),
            // SAFETY: a number in, a number out
            other => return Err(Halt::Said(io::Error::from_raw_os_error(unsafe { RtlNtStatusToDosError(other) } as i32))),
        }
        // SAFETY: just opened, and nobody else's
        let open = unsafe { OwnedHandle::from_raw_handle(handle) };
        let mut there = vec![0u16; 512];
        loop {
            // SAFETY: the handle is open and the buffer is as long as is said
            let n = unsafe { GetFinalPathNameByHandleW(open.as_raw_handle(), there.as_mut_ptr(), there.len() as u32, 0) } as usize;
            match n {
                // it is there, and has no name to be used by: never "nothing is there"
                0 => return Err(Halt::Said(io::Error::other(io::Error::last_os_error()))),
                n if n < there.len() => return Ok(OsString::from_wide(&there[..n]).into()),
                // the length it needs
                n => there.resize(n + 1, 0),
            }
        }
    }

    #[cfg(test)]
    use super::tests;
    #[cfg(test)]
    pub(super) fn is_opened_whole(p: &Path) -> bool {
        whole(p).is_ok()
    }
    #[cfg(test)]
    pub(super) const MOST: usize = MOST_LINKS;
}

#[cfg(test)]
#[path = "links_tests.rs"]
pub(crate) mod tests;
