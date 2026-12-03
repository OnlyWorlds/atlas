//! The commit's Windows calls: the staged file replaces the destination whole
//! (MoveFileExW, write-through), and a refused replace is told apart: another
//! program's hold (Chrome: InvalidStateError) or a refusal of the file itself
//! (its access list: never a busy name).

use crate::errors::{FsError, FsResult};
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, MoveFileExW, DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, OPEN_EXISTING,
};

fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

/// Can the destination be deleted right now (what a replace needs)? Err(code) when not.
fn probe_delete(dest: &Path) -> Result<(), u32> {
    let w = wide(dest);
    unsafe {
        let h = CreateFileW(w.as_ptr(), DELETE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, std::ptr::null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, std::ptr::null_mut());
        if h == INVALID_HANDLE_VALUE {
            return Err(GetLastError());
        }
        CloseHandle(h);
    }
    Ok(())
}

pub fn replace(staging: &Path, dest: &Path) -> FsResult<()> {
    let (s, d) = (wide(staging), wide(dest));
    let ok = unsafe { MoveFileExW(s.as_ptr(), d.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) };
    if ok != 0 {
        return Ok(());
    }
    let code = unsafe { GetLastError() } as i32;
    let hold = FsError::invalid_state("An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.");
    match code {
        32 | 33 | 1224 => Err(hold),
        5 => match probe_delete(dest) {
            Err(32) | Err(33) => Err(hold),
            Err(5) => Err(FsError::not_allowed("The file refused to be replaced (its access list).")),
            // the replace was refused, then the file could be deleted: a hold that let go in between
            _ => Err(hold),
        },
        _ => Err(crate::errors::map_io(crate::errors::Op::Commit, &std::io::Error::from_raw_os_error(code))),
    }
}
