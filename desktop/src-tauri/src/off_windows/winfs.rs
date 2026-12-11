//! The commit off Windows: the staged file (made beside the destination, so on its volume) takes
//! the destination's mode, reaches the disk, and replaces the destination whole by `rename`; then
//! the folder reaches the disk too. A refused replace is said as the system refused it: the folder
//! (`EACCES`) or a sticky folder or an immutable flag (`EPERM`). Nothing holds a file against
//! another program here, so there is no busy case.

use crate::errors::{map_io, FsError, FsResult, Op};
use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

pub fn replace(staging: &Path, dest: &Path) -> FsResult<()> {
    // the destination's mode, so a file only its owner could read never becomes readable by others;
    // the permission bits only (a set-id bit is never carried onto the new file)
    match fs::metadata(dest) {
        Ok(m) => {
            // set only when it differs: a drive or share that refuses chmod (FAT, exFAT, SMB) still
            // saves when the modes already agree, and a refused chmod is named as such
            let want = m.permissions().mode() & 0o777;
            let have = fs::metadata(staging).map_err(|e| map_io(Op::Commit, &e))?.permissions().mode() & 0o777;
            if want != have {
                fs::set_permissions(staging, fs::Permissions::from_mode(want)).map_err(|_| {
                    FsError::not_allowed("This drive did not let the saved file keep the old file's permissions, so nothing was replaced.")
                })?;
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(refusal(&e)),
    }
    // the file, then its folder
    fs::File::open(staging).and_then(|f| f.sync_all()).map_err(|e| map_io(Op::Commit, &e))?;
    fs::rename(staging, dest).map_err(|e| refusal(&e))?;
    // the replace has happened: a folder that cannot be synced (some file systems refuse it) is
    // not told as a failed save
    if let Some(dir) = dest.parent() {
        let _ = fs::File::open(dir).and_then(|d| d.sync_all());
    }
    Ok(())
}

/// A refused commit, in the words the shell uses on Windows for the same refusal.
fn refusal(e: &io::Error) -> FsError {
    match e.raw_os_error() {
        Some(libc::EACCES) => FsError::not_allowed("The folder refused to have this file replaced (its permissions)."),
        Some(libc::EPERM) => FsError::not_allowed("The file refused to be replaced (a sticky folder or an immutable flag)."),
        _ => map_io(Op::Commit, e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ow-commit-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn the_staged_file_takes_the_destinations_mode() {
        let d = folder("mode");
        let (dest, staging) = (d.join("a.json"), d.join(".a.json.owstage-0123456789abcdef"));
        fs::write(&dest, b"old").unwrap();
        fs::set_permissions(&dest, fs::Permissions::from_mode(0o600)).unwrap();
        fs::write(&staging, b"new").unwrap();
        fs::set_permissions(&staging, fs::Permissions::from_mode(0o644)).unwrap();
        replace(&staging, &dest).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"new");
        assert_eq!(fs::metadata(&dest).unwrap().permissions().mode() & 0o777, 0o600);
        assert!(!staging.exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_new_file_keeps_the_mode_it_was_made_with() {
        let d = folder("new");
        let (dest, staging) = (d.join("b.json"), d.join(".b.json.owstage-0123456789abcdef"));
        fs::write(&staging, b"new").unwrap();
        fs::set_permissions(&staging, fs::Permissions::from_mode(0o640)).unwrap();
        replace(&staging, &dest).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"new");
        assert_eq!(fs::metadata(&dest).unwrap().permissions().mode() & 0o777, 0o640);
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn refusals_are_named_and_never_busy() {
        let acc = refusal(&io::Error::from_raw_os_error(libc::EACCES));
        assert_eq!((acc.name, acc.message.as_str()), ("NotAllowedError", "The folder refused to have this file replaced (its permissions)."));
        let perm = refusal(&io::Error::from_raw_os_error(libc::EPERM));
        assert_eq!((perm.name, perm.message.as_str()), ("NotAllowedError", "The file refused to be replaced (a sticky folder or an immutable flag)."));
        // EIO and EPIPE (5 and 32: a refusal and a hold on Windows) are neither here
        for code in [libc::EIO, libc::EPIPE] {
            let e = refusal(&io::Error::from_raw_os_error(code));
            assert_eq!(e.name, "UnknownError", "{code}");
        }
    }

    #[test]
    fn a_folder_without_write_refuses_the_replace() {
        // SAFETY: reads the process's own id
        if unsafe { libc::geteuid() } == 0 {
            return; // the superuser is refused nothing
        }
        let d = folder("refused");
        let (dest, staging) = (d.join("c.json"), d.join(".c.json.owstage-0123456789abcdef"));
        fs::write(&dest, b"old").unwrap();
        fs::write(&staging, b"new").unwrap();
        fs::set_permissions(&d, fs::Permissions::from_mode(0o555)).unwrap();
        let r = replace(&staging, &dest);
        fs::set_permissions(&d, fs::Permissions::from_mode(0o755)).unwrap();
        let e = r.unwrap_err();
        assert_eq!(e.message, "The folder refused to have this file replaced (its permissions).");
        assert_eq!(fs::read(&dest).unwrap(), b"old");
        fs::remove_dir_all(&d).unwrap();
    }
}
