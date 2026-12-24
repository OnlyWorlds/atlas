//! What a native operation answers the page: a DOMException's name and message,
//! named per operation as Chrome names it (§2b "Busy is busy, per operation",
//! §9.5; measured in Chrome 158: desktop/measurements/chrome-busy.json).

use serde::Serialize;
use std::io;

#[derive(Debug, Serialize, Clone)]
pub struct FsError {
    pub name: &'static str,
    pub message: String,
}

pub type FsResult<T> = Result<T, FsError>;

impl FsError {
    pub fn new(name: &'static str, message: impl Into<String>) -> Self {
        FsError { name, message: message.into() }
    }
    pub fn not_found() -> Self {
        Self::new("NotFoundError", "A requested file or directory could not be found at the time an operation was processed.")
    }
    /// The drive, share or machine a folder is on is not there, or does not answer. Never `not_found`, by
    /// which the page reads that a file or folder is gone. A name of the app's own: Chrome has none.
    pub fn unreachable() -> Self {
        Self::new("UnreachableError", "The drive this folder is on cannot be reached.")
    }
    pub fn type_mismatch() -> Self {
        Self::new("TypeMismatchError", "The path supplied exists, but was not an entry of requested type.")
    }
    pub fn bad_name() -> Self {
        Self::new("TypeError", "Name is not allowed.")
    }
    /// P18: an `.exe`, a `.dll` or the app's own file beside the exe, never written, replaced or removed.
    pub fn beside_exe() -> Self {
        Self::new("NotAllowedError", "This file sits beside the app's own program, so the app does not change it.")
    }
    pub fn outside() -> Self {
        Self::new("NotAllowedError", "The request is outside the folders this app was given.")
    }
    pub fn unknown_token() -> Self {
        Self::new("NotFoundError", "This handle is not one the app gave out.")
    }
    pub fn not_empty() -> Self {
        Self::new("InvalidModificationError", "The object can not be modified in this way.")
    }
    pub fn read_only() -> Self {
        Self::new("NoModificationAllowedError", "Cannot write to a read-only file.")
    }
    pub fn not_allowed(msg: impl Into<String>) -> Self {
        Self::new("NotAllowedError", msg)
    }
    pub fn abort() -> Self {
        Self::new("AbortError", "The user aborted a request.")
    }
    pub fn invalid_state(msg: impl Into<String>) -> Self {
        Self::new("InvalidStateError", msg)
    }
}

/// The operation a Windows failure happened in: the same failure is named
/// differently for a read, a staging, a commit and a remove (§8, §9.5).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Op {
    Read,
    Stage,
    Commit,
    Remove,
    Create,
    List,
}

// Windows names its failures by raw code; off Windows they are read by `io::ErrorKind` (there 5 is
// EIO and 32 is EPIPE, nothing like a refusal or a hold).
#[cfg(windows)]
const ERROR_ACCESS_DENIED: i32 = 5;
#[cfg(windows)]
const ERROR_SHARING_VIOLATION: i32 = 32;
#[cfg(windows)]
const ERROR_LOCK_VIOLATION: i32 = 33;
#[cfg(windows)]
const ERROR_FILE_NOT_FOUND: i32 = 2;
#[cfg(windows)]
const ERROR_PATH_NOT_FOUND: i32 = 3;
#[cfg(windows)]
const ERROR_DIR_NOT_EMPTY: i32 = 145;
#[cfg(windows)]
const ERROR_USER_MAPPED_FILE: i32 = 1224;
#[cfg(windows)]
const ERROR_DISK_FULL: i32 = 112;

/// Is this failure another program holding the file (a hold), as opposed to
/// a refusal by the file's attribute or access list?
#[cfg(windows)]
pub fn is_hold(code: i32) -> bool {
    matches!(code, ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION | ERROR_USER_MAPPED_FILE)
}

/// Off Windows nothing holds a file against another program: there is no busy case.
#[cfg(not(windows))]
pub fn is_hold(_code: i32) -> bool {
    false
}

/// Is it the drive that is away, by the failure's own code? 2 and 3 are said of a missing file and of a
/// drive letter nobody has alike: there the folder's root is asked (`grants::drive_away`).
#[cfg(windows)]
pub fn is_away(e: &io::Error) -> bool {
    matches!(
        e.raw_os_error(),
        Some(
            15 // no such drive
            | 20 | 21 // no such device; not ready (no disk in it)
            | 51 | 53 | 55 | 59 | 64 | 67 // the machine, its path, its share or the connection to it
            | 121 // it did not answer in time
            | 433 // a device that does not exist
            | 1112 | 1167 // no disk in the drive; not connected
            | 1117 // the device failed while it was asked: a disk pulled out (a bad place on one is 23)
            | 1201 | 1203 | 1222 // a remembered drive that is not connected; no network for this path; none at all
            | 1231 | 1232 | 1236 | 1256 // the network, the machine; the connection broken off; the machine is down
            | 1460 // it did not answer in time
            | 2250 // this network connection does not exist
        )
    )
}
/// Off Windows an unplugged disk is a folder that is empty or missing: `grants::drive_away` looks.
#[cfg(not(windows))]
pub fn is_away(e: &io::Error) -> bool {
    let code = e.raw_os_error().unwrap_or(-1);
    #[cfg(target_os = "linux")]
    if code == libc::ENOMEDIUM {
        return true;
    }
    [libc::ENODEV, libc::ENXIO, libc::ENOTCONN, libc::ESTALE, libc::ETIMEDOUT, libc::EHOSTDOWN, libc::EHOSTUNREACH, libc::ENETDOWN, libc::ENETUNREACH].contains(&code)
}

#[cfg(windows)]
fn is_not_found(e: &io::Error, code: i32) -> bool {
    code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND || e.kind() == io::ErrorKind::NotFound
}
#[cfg(not(windows))]
fn is_not_found(e: &io::Error, _code: i32) -> bool {
    // a name under something that is not a folder: nothing is found there, as Windows's code 3
    matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory)
}

#[cfg(windows)]
fn is_not_empty(_e: &io::Error, code: i32) -> bool {
    code == ERROR_DIR_NOT_EMPTY
}
#[cfg(not(windows))]
fn is_not_empty(e: &io::Error, _code: i32) -> bool {
    e.kind() == io::ErrorKind::DirectoryNotEmpty
}

#[cfg(windows)]
fn is_refusal(e: &io::Error, code: i32) -> bool {
    code == ERROR_ACCESS_DENIED || e.kind() == io::ErrorKind::PermissionDenied
}
#[cfg(not(windows))]
fn is_refusal(e: &io::Error, _code: i32) -> bool {
    // EACCES and EPERM, and a volume mounted read-only
    matches!(e.kind(), io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem)
}

#[cfg(windows)]
fn is_full(_e: &io::Error, code: i32) -> bool {
    code == ERROR_DISK_FULL
}
#[cfg(not(windows))]
fn is_full(e: &io::Error, _code: i32) -> bool {
    matches!(e.kind(), io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded)
}

/// A refusal, in the words each system's people know it by.
#[cfg(windows)]
const REFUSED: &str = "The file or folder refused this operation (its attributes or access list).";
#[cfg(not(windows))]
const REFUSED: &str = "The file or folder refused this operation (its permissions).";

pub fn map_io(op: Op, e: &io::Error) -> FsError {
    let code = e.raw_os_error().unwrap_or(-1);
    // first: Rust names 53 and 67 `NotFound`
    if is_away(e) {
        return FsError::unreachable();
    }
    if is_not_found(e, code) {
        return FsError::not_found();
    }
    if is_hold(code) {
        return match op {
            // Chrome: a read of a held file, and the read-back, answer NotReadableError
            Op::Read => FsError::new("NotReadableError", "The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired."),
            // Chrome: staging with the existing data copied answers NoModificationAllowedError
            Op::Stage => FsError::new("NoModificationAllowedError", "An attempt was made to write to a file or directory which could not be modified due to the state of the underlying filesystem."),
            // Chrome: the commit (the swap-in at close) answers InvalidStateError
            Op::Commit => FsError::invalid_state("An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk."),
            // Chrome 158 answers a remove of a held file InvalidStateError (measured,
            // desktop/measurements/chrome-readonly-folder.json); here it stays a busy name of its own,
            // read as busy all the same
            Op::Remove => FsError::new("NoModificationAllowedError", "An attempt was made to write to a file or directory which could not be modified due to the state of the underlying filesystem."),
            // A create meets no hold in practice (a new name cannot be held); if one comes, it is
            // never the name the page reads as a read-only folder at a create (fs-utils `createdOnDisk`)
            Op::Create => FsError::invalid_state("An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk."),
            Op::List => FsError::new("NotReadableError", "The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired."),
        };
    }
    if is_not_empty(e, code) {
        return FsError::not_empty();
    }
    if is_refusal(e, code) {
        // a refusal, not a hold: never one of the three busy names
        return FsError::not_allowed(REFUSED);
    }
    if is_full(e, code) {
        return FsError::new("QuotaExceededError", "The disk is full.");
    }
    FsError::new("UnknownError", format!("The operation failed for an unknown transient reason (os error {code})."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(op: Op, e: io::Error) -> &'static str {
        map_io(op, &e).name
    }

    #[test]
    fn each_systems_failures_are_named_as_chrome_names_them() {
        // by kind, on every system
        assert_eq!(named(Op::Read, io::Error::from(io::ErrorKind::NotFound)), "NotFoundError");
        assert_eq!(named(Op::Remove, io::Error::from(io::ErrorKind::PermissionDenied)), "NotAllowedError");
        // by this system's own codes
        #[cfg(windows)]
        {
            let w = |c: i32| io::Error::from_raw_os_error(c);
            assert_eq!(named(Op::Read, w(2)), "NotFoundError");
            assert_eq!(named(Op::Read, w(3)), "NotFoundError");
            assert_eq!(named(Op::Read, w(32)), "NotReadableError");
            assert_eq!(named(Op::Stage, w(33)), "NoModificationAllowedError");
            assert_eq!(named(Op::Commit, w(1224)), "InvalidStateError");
            assert_eq!(named(Op::Remove, w(145)), "InvalidModificationError");
            assert_eq!(named(Op::Remove, w(5)), "NotAllowedError");
            assert_eq!(named(Op::Stage, w(112)), "QuotaExceededError");
            // a drive that is away is no missing folder, whatever was asked of it
            for code in [15, 20, 21, 51, 53, 55, 59, 64, 67, 121, 433, 1112, 1117, 1167, 1201, 1203, 1222, 1231, 1232, 1236, 1256, 1460, 2250] {
                for op in [Op::Read, Op::Stage, Op::Commit, Op::Remove, Op::Create, Op::List] {
                    assert_eq!(named(op, w(code)), "UnreachableError", "{code}");
                }
            }
            // the share is there and wants a sign-in, or a disk has a bad place: neither is away
            assert_eq!([named(Op::List, w(1326)), named(Op::Read, w(23))], ["UnknownError"; 2]);
            assert_eq!(map_io(Op::Remove, &w(5)).message, "The file or folder refused this operation (its attributes or access list).");
        }
        #[cfg(not(windows))]
        {
            let u = |c: i32| io::Error::from_raw_os_error(c);
            assert_eq!(named(Op::Read, u(libc::ENOENT)), "NotFoundError");
            assert_eq!(named(Op::Read, u(libc::ENOTDIR)), "NotFoundError");
            assert_eq!(named(Op::Remove, u(libc::ENOTEMPTY)), "InvalidModificationError");
            assert_eq!(named(Op::Remove, u(libc::EACCES)), "NotAllowedError");
            assert_eq!(named(Op::Remove, u(libc::EPERM)), "NotAllowedError");
            assert_eq!(named(Op::Stage, u(libc::EROFS)), "NotAllowedError");
            assert_eq!(named(Op::Stage, u(libc::ENOSPC)), "QuotaExceededError");
            assert_eq!(named(Op::Stage, u(libc::EDQUOT)), "QuotaExceededError");
            assert_eq!(map_io(Op::Remove, &u(libc::EACCES)).message, "The file or folder refused this operation (its permissions).");
            for code in [libc::ENODEV, libc::ENXIO, libc::ENOTCONN, libc::ESTALE, libc::ETIMEDOUT, libc::EHOSTDOWN, libc::EHOSTUNREACH, libc::ENETDOWN, libc::ENETUNREACH] {
                assert_eq!(named(Op::List, u(code)), "UnreachableError", "{code}");
            }
            // Windows's refusal and hold codes mean other things here: never a refusal, never busy
            for op in [Op::Read, Op::Stage, Op::Commit, Op::Remove] {
                assert_eq!(named(op, u(libc::EIO)), "UnknownError", "EIO is 5");
                assert_eq!(named(op, u(libc::EPIPE)), "UnknownError", "EPIPE is 32");
            }
            assert!(!is_hold(libc::EBUSY));
        }
    }
}
