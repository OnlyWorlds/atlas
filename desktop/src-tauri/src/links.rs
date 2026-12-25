//! Where a road in a folder leads, found out without asking another computer. Windows connects to the computer a link
//! names as soon as it is asked where the link leads, and may offer it the person's sign-in; and a folder may be a
//! stranger's, with any link in it. So a road is first opened whole with Windows told to stop at any link, and one with
//! a link on it is read link by link, each for its own words: one that leads to another computer ends it, unasked.
//! The folder itself is the person's choice, on a network drive too: the computer it lies on is no other.

use crate::errors::is_away;
use crate::grants::disk;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf, Prefix};

/// How many links one road may go through: as many as Windows follows.
const MOST_LINKS: usize = 63;

/// Why a road is not followed to its end.
#[derive(Debug)]
pub(crate) enum Stopped {
    /// It leads to another computer, and nobody was asked.
    Elsewhere,
    /// The disk refuses the look itself, or is away: a link may well be there, so nobody was asked.
    Unread(io::Error),
    /// No link to another computer is on it, and this is the disk's answer.
    Disk(io::Error),
}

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

/// Whether a link says where it leads with a root, and neither a drive nor a computer before it: `\worlds\x`, from the
/// root of the link's own drive, or the system's own words. `\Device\Mup\host\share` is a road to another computer,
/// and names none. Which of the two it is, the link's data says (`from_its_drive`).
fn in_the_systems_words(to: &Path) -> bool {
    cfg!(windows) && to.has_root() && !matches!(to.components().next(), Some(Component::Prefix(_)))
}

/// Whether the symbolic link at `p` is marked as one read from where it lies: a root in it is then its own drive's.
/// Measured: Windows looks for such a `\Device\Mup\host\share` on that drive, and connects to nobody.
#[cfg(windows)]
fn from_its_drive(p: &Path) -> bool {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT};
    const FSCTL_GET_REPARSE_POINT: u32 = 0x0009_00A8;
    const SYMLINK: u32 = 0xA000_000C;
    const RELATIVE: u32 = 1;
    let Ok(link) = fs::OpenOptions::new().access_mode(0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT).open(p) else { return false };
    // the most a link's data may be; in it the tag, two lengths, the four places of its two names, then the marks
    let (mut data, mut n) = (vec![0u8; 16 << 10], 0u32);
    // SAFETY: the handle is open and the buffer is as long as is said, both until the call returns
    let read = unsafe { windows_sys::Win32::System::IO::DeviceIoControl(link.as_raw_handle(), FSCTL_GET_REPARSE_POINT, std::ptr::null(), 0, data.as_mut_ptr().cast(), data.len() as u32, &mut n, std::ptr::null_mut()) };
    let word = |at: usize| u32::from_le_bytes([data[at], data[at + 1], data[at + 2], data[at + 3]]);
    read != 0 && n >= 20 && word(0) == SYMLINK && word(16) & RELATIVE != 0
}
#[cfg(not(windows))]
fn from_its_drive(_p: &Path) -> bool {
    true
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
/// Where the disk refuses the look itself, a link may well be there, and Windows would follow it all the same: `Unread`.
/// Any other answer is none, since a stick's plain file system knows no links and says so in words of its own.
pub(crate) fn link_at(p: &Path) -> Result<Option<PathBuf>, Stopped> {
    #[cfg(test)]
    tests::looked(p);
    const HELD: i32 = 32;
    match fs::read_link(disk(p)) {
        Ok(to) => Ok(Some(to)),
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied || is_away(&e) || (cfg!(windows) && e.raw_os_error() == Some(HELD)) => Err(Stopped::Unread(e)),
        Err(_) => Ok(None),
    }
}

/// The first link on a path.
struct Link {
    at: PathBuf,
    says: PathBuf,
    /// The path with what it says put for it.
    next: PathBuf,
}

/// None when no link is on the path. A folder above `home` that nobody may look at is no matter: `home` is known by
/// its own place on disk, past every link.
fn past_a_link(home: &Path, p: &Path) -> Result<Option<Link>, Stopped> {
    let mut at = PathBuf::new();
    let mut parts = p.components();
    while let Some(c) = parts.next() {
        at.push(c);
        if matches!(c, Component::Normal(_)) {
            let says = match link_at(&at) {
                Err(_) if at != p && home.starts_with(&at) => None,
                look => look?,
            };
            if let Some(says) = says {
                let beside = at.parent().unwrap_or(Path::new(""));
                let next = beside.join(&says).join(parts.as_path());
                return Ok(Some(Link { at, says, next }));
            }
        }
    }
    Ok(None)
}

/// Where a path leads, asked of Windows.
fn asked(p: &Path) -> Result<PathBuf, Stopped> {
    #[cfg(test)]
    tests::asked(p);
    fs::canonicalize(disk(p)).map_err(Stopped::Disk)
}

/// Where `p`, a road below `known`, leads on this computer, or on the one `home` lies on; or why it is not followed.
/// `known`, a folder of `home`'s, is known by its own place on disk, so links are looked for below it alone: a cloud
/// drive marks each of its files as a link is marked, and a road walked from the drive's root for each makes a listing
/// of thousands take seconds.
pub(crate) fn leads_to(home: &Path, known: &Path, p: &Path) -> Result<PathBuf, Stopped> {
    let (mut at, mut linked) = (known.to_path_buf(), false);
    for c in p.components().skip(known.components().count()) {
        at.push(c);
        linked = link_at(&at)?.is_some();
        if linked {
            break;
        }
    }
    if !linked {
        return asked(p);
    }
    let mut road = p.to_path_buf();
    for _ in 0..MOST_LINKS {
        let Some(link) = past_a_link(home, &road)? else { return asked(p) };
        if in_the_systems_words(&link.says) && !from_its_drive(&link.at) || on_another_computer(home, &link.next) {
            return Err(Stopped::Elsewhere);
        }
        road = link.next;
    }
    Err(Stopped::Elsewhere)
}

/// Where `p`, any road below `home`, leads: in one asking when no link is on it, as nearly every road has none, and
/// link by link when one is.
pub(crate) fn road(home: &Path, p: &Path) -> Result<PathBuf, Stopped> {
    unlinked(disk(p)).map_or_else(|| leads_to(home, home, p), Ok)
}

/// Whether Windows may be asked about `p`, a name in `home`: no link to another computer is there, nor one nobody can read.
pub(crate) fn may_be_asked(home: &Path, p: &Path) -> bool {
    !matches!(road(home, p), Err(Stopped::Elsewhere | Stopped::Unread(_)))
}

/// Where `p` is on disk, when no link of any kind is on it: the whole path is opened in one, and Windows stops at the
/// first link it meets, whoever put it there and however short a time ago. It costs what asking for the place costs.
/// None: a link is on it, or it can't be opened this way (nothing is there, a disk that is away, no verbatim path).
#[cfg(windows)]
fn unlinked(p: &Path) -> Option<PathBuf> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
    use windows_sys::Wdk::Storage::FileSystem::{NtCreateFile, FILE_OPEN, FILE_OPEN_FOR_BACKUP_INTENT, FILE_SYNCHRONOUS_IO_NONALERT};
    use windows_sys::Win32::Foundation::UNICODE_STRING;
    use windows_sys::Win32::Storage::FileSystem::{GetFinalPathNameByHandleW, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, SYNCHRONIZE};
    const CASE_INSENSITIVE: u32 = 0x40;
    const DONT_REPARSE: u32 = 0x1000;
    // the path in the system's own words. A share's road there (`\??\UNC`) is itself more than a name, and would stop it
    let p: Vec<u16> = p.as_os_str().encode_wide().collect();
    let ours = |of: &str, so: &str| p.starts_with(&of.encode_utf16().collect::<Vec<_>>()).then(|| so.encode_utf16().chain(p[of.len()..].iter().copied()).collect());
    let mut name: Vec<u16> = ours(r"\\?\UNC\", r"\Device\Mup\").or_else(|| ours(r"\\?\", r"\??\"))?;
    let bytes = u16::try_from(name.len() * 2).ok()?;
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
    if status != 0 {
        return None;
    }
    // SAFETY: just opened, and nobody else's
    let open = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut there = vec![0u16; 512];
    loop {
        // SAFETY: the handle is open and the buffer is as long as is said
        let n = unsafe { GetFinalPathNameByHandleW(open.as_raw_handle(), there.as_mut_ptr(), there.len() as u32, 0) } as usize;
        match n {
            0 => return None,
            n if n < there.len() => return Some(std::ffi::OsString::from_wide(&there[..n]).into()),
            // the length it needs
            n => there.resize(n + 1, 0),
        }
    }
}
/// Off Windows a link names no computer: another one's folder is a mounted folder like any other.
#[cfg(not(windows))]
fn unlinked(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok()
}

#[cfg(test)]
#[path = "links_tests.rs"]
pub(crate) mod tests;
