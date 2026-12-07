//! What the shell asks of Windows for the service (job 2's §2c): this user's SID (the door's name
//! carries it), whether this process is elevated, and D3's check of the door's holder: the pipe's
//! server process is the very program file beside the app, by its identity on disk.

use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows_sys::Win32::System::Threading::*;

struct Owned(HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn token_info(class: TOKEN_INFORMATION_CLASS) -> std::io::Result<Vec<u8>> {
    unsafe {
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let tok = Owned(tok);
        let mut len = 0u32;
        GetTokenInformation(tok.0, class, std::ptr::null_mut(), 0, &mut len);
        let mut buf = vec![0u8; len as usize];
        if GetTokenInformation(tok.0, class, buf.as_mut_ptr() as *mut _, len, &mut len) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(buf)
    }
}

/// This Windows user's security identifier, as a string (`S-1-5-21-…`).
pub fn user_sid() -> std::io::Result<String> {
    let buf = token_info(TokenUser)?;
    unsafe {
        let tu = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut s: windows_sys::core::PWSTR = std::ptr::null_mut();
        if ConvertSidToStringSidW(tu.User.Sid, &mut s) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let mut n = 0;
        while *s.add(n) != 0 {
            n += 1;
        }
        let out = String::from_utf16_lossy(std::slice::from_raw_parts(s, n));
        LocalFree(s as _);
        Ok(out)
    }
}

/// Whether this process runs elevated (an app started as an administrator starts no service, §2g.1).
pub fn is_elevated() -> bool {
    match token_info(TokenElevation) {
        Ok(buf) if buf.len() >= 4 => u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) != 0,
        _ => false,
    }
}

/// A file's identity on disk: its volume and its index, however its path is spelled.
pub fn file_id(p: &Path) -> std::io::Result<(u32, u64)> {
    let f = std::fs::File::open(p)?;
    unsafe {
        let mut info: BY_HANDLE_FILE_INFORMATION = std::mem::zeroed();
        if GetFileInformationByHandle(f.as_raw_handle() as HANDLE, &mut info) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok((info.dwVolumeSerialNumber, ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64))
    }
}

fn process_image(pid: u32) -> std::io::Result<PathBuf> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let h = Owned(h);
        let mut buf = vec![0u16; 32768];
        let mut n = buf.len() as u32;
        if QueryFullProcessImageNameW(h.0, 0, buf.as_mut_ptr(), &mut n) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        buf.truncate(n as usize);
        Ok(PathBuf::from(std::ffi::OsString::from_wide(&buf)))
    }
}

/// D3: the pipe's server process is the program file `expected`, by its identity on disk. Any step
/// that fails reads as "not ours", and nothing is sent.
pub fn server_is(pipe: HANDLE, expected: &Path) -> bool {
    let mut pid = 0u32;
    if unsafe { GetNamedPipeServerProcessId(pipe, &mut pid) } == 0 || pid == 0 {
        return false;
    }
    let Ok(image) = process_image(pid) else { return false };
    match (file_id(&image), file_id(expected)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// SECURITY_IDENTIFICATION with SECURITY_SQOS_PRESENT: the client asks only to be identified (D3).
pub const SQOS_IDENTIFICATION: u32 = SECURITY_IDENTIFICATION;
