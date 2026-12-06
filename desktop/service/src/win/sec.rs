//! Windows security: this user's SID, explicit protected access lists (D1, D4, §8.2), reading an
//! access list back (S3), the system's cryptographic generator (D4), elevation, file identity.

use std::ffi::c_void;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::Cryptography::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Threading::*;

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
pub fn wide_path(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}
pub fn from_wide_ptr(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    unsafe {
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }
}

/// A handle closed when dropped.
pub struct Owned(pub HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe { CloseHandle(self.0) };
        }
    }
}
unsafe impl Send for Owned {}
unsafe impl Sync for Owned {}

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
        if GetTokenInformation(tok.0, class, buf.as_mut_ptr() as *mut c_void, len, &mut len) == 0 {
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
        let mut s: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(tu.User.Sid, &mut s) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let out = from_wide_ptr(s);
        LocalFree(s as *mut c_void);
        Ok(out)
    }
}

/// Whether this process runs elevated (§2c: an elevated bridge starts no service).
pub fn is_elevated() -> bool {
    match token_info(TokenElevation) {
        Ok(buf) if buf.len() >= 4 => unsafe { (*(buf.as_ptr() as *const TOKEN_ELEVATION)).TokenIsElevated != 0 },
        _ => false,
    }
}

/// The pipe's access list (D1): this user's SID alone, protected, with the rights to read and write
/// the pipe and to make further instances (FILE_GENERIC_READ | FILE_GENERIC_WRITE, which holds
/// FILE_CREATE_PIPE_INSTANCE).
pub const PIPE_RIGHTS: u32 = FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_CREATE_PIPE_INSTANCE;
pub fn pipe_sddl(sid: &str) -> String {
    format!("D:P(A;;0x{:x};;;{})", PIPE_RIGHTS, sid)
}
/// A file of the data folder (D4, §8.2): this user alone, full rights, protected.
pub fn file_sddl(sid: &str) -> String {
    format!("D:P(A;;FA;;;{sid})")
}
/// The data folder: the same, inherited by what is made in it.
pub fn dir_sddl(sid: &str) -> String {
    format!("D:P(A;OICI;FA;;;{sid})")
}

/// A security descriptor made from SDDL, freed when dropped, and SECURITY_ATTRIBUTES over it.
pub struct SecDesc {
    sd: PSECURITY_DESCRIPTOR,
    pub attrs: SECURITY_ATTRIBUTES,
}
unsafe impl Send for SecDesc {}
unsafe impl Sync for SecDesc {}
impl SecDesc {
    pub fn from_sddl(sddl: &str) -> std::io::Result<Box<SecDesc>> {
        let w = wide(sddl);
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(), SDDL_REVISION_1, &mut sd, std::ptr::null_mut()) == 0 {
                return Err(std::io::Error::last_os_error());
            }
        }
        let mut b = Box::new(SecDesc {
            sd,
            attrs: SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd, bInheritHandle: 0 },
        });
        b.attrs.lpSecurityDescriptor = b.sd;
        Ok(b)
    }
    pub fn attrs_ptr(&mut self) -> *mut SECURITY_ATTRIBUTES {
        &mut self.attrs
    }
}
impl Drop for SecDesc {
    fn drop(&mut self) {
        unsafe { LocalFree(self.sd as *mut c_void) };
    }
}

/// Makes a folder closed to everyone but this user (its access list set at creation). An existing
/// folder is left as it is.
pub fn create_dir_protected(p: &Path, sid: &str) -> std::io::Result<()> {
    if p.is_dir() {
        return Ok(());
    }
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut sd = SecDesc::from_sddl(&dir_sddl(sid))?;
    let w = wide_path(p);
    unsafe {
        if CreateDirectoryW(w.as_ptr(), sd.attrs_ptr()) == 0 {
            let e = GetLastError();
            if e != ERROR_ALREADY_EXISTS {
                return Err(std::io::Error::from_raw_os_error(e as i32));
            }
        }
    }
    Ok(())
}

/// Creates a new file (it must not exist) closed to everyone but this user, its protected access
/// list set at creation, and returns it open for writing.
pub fn create_new_protected(p: &Path, sid: &str) -> std::io::Result<std::fs::File> {
    use std::os::windows::io::FromRawHandle;
    let mut sd = SecDesc::from_sddl(&file_sddl(sid))?;
    let w = wide_path(p);
    unsafe {
        let h = CreateFileW(
            w.as_ptr(),
            GENERIC_WRITE | GENERIC_READ,
            0,
            sd.attrs_ptr(),
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            std::ptr::null_mut(),
        );
        if h == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error());
        }
        Ok(std::fs::File::from_raw_handle(h as _))
    }
}

/// Creates a new file whose access list is copied from another file (§2l: the file beside a
/// settings file gets the original's protection). Not inherited: set explicitly.
pub fn create_new_with_dacl_of(p: &Path, model: &Path) -> std::io::Result<std::fs::File> {
    let f = std::fs::OpenOptions::new().write(true).create_new(true).open(p)?;
    copy_dacl(model, p)?;
    Ok(f)
}

/// The access list of a named object (a file or a pipe instance by its handle), as SDDL.
pub fn dacl_sddl_of_path(p: &Path) -> std::io::Result<String> {
    let w = wide_path(p);
    unsafe {
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let r = GetNamedSecurityInfoW(
            w.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if r != ERROR_SUCCESS {
            return Err(std::io::Error::from_raw_os_error(r as i32));
        }
        sd_to_sddl(sd)
    }
}

pub fn dacl_sddl_of_handle(h: HANDLE) -> std::io::Result<String> {
    unsafe {
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let r = GetSecurityInfo(
            h,
            SE_KERNEL_OBJECT,
            DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut sd,
        );
        if r != ERROR_SUCCESS {
            return Err(std::io::Error::from_raw_os_error(r as i32));
        }
        sd_to_sddl(sd)
    }
}

unsafe fn sd_to_sddl(sd: PSECURITY_DESCRIPTOR) -> std::io::Result<String> {
    let mut s: *mut u16 = std::ptr::null_mut();
    let ok = ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, DACL_SECURITY_INFORMATION, &mut s, std::ptr::null_mut());
    LocalFree(sd as *mut c_void);
    if ok == 0 {
        return Err(std::io::Error::last_os_error());
    }
    let out = from_wide_ptr(s);
    LocalFree(s as *mut c_void);
    Ok(out)
}

/// Sets on `to` the access list `from` has, protected if `from`'s is (§2l).
pub fn copy_dacl(from: &Path, to: &Path) -> std::io::Result<()> {
    let wf = wide_path(from);
    let wt = wide_path(to);
    unsafe {
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let r = GetNamedSecurityInfoW(
            wf.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut dacl,
            std::ptr::null_mut(),
            &mut sd,
        );
        if r != ERROR_SUCCESS {
            return Err(std::io::Error::from_raw_os_error(r as i32));
        }
        let mut control: u16 = 0;
        let mut rev = 0u32;
        GetSecurityDescriptorControl(sd, &mut control, &mut rev);
        let protect = if control & SE_DACL_PROTECTED != 0 { PROTECTED_DACL_SECURITY_INFORMATION } else { UNPROTECTED_DACL_SECURITY_INFORMATION };
        let r = SetNamedSecurityInfoW(
            wt.as_ptr() as *mut u16,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | protect,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            dacl,
            std::ptr::null_mut(),
        );
        LocalFree(sd as *mut c_void);
        if r != ERROR_SUCCESS {
            return Err(std::io::Error::from_raw_os_error(r as i32));
        }
    }
    Ok(())
}

/// Bytes from the system's cryptographic generator (D4).
pub fn random_bytes(n: usize) -> std::io::Result<Vec<u8>> {
    let mut b = vec![0u8; n];
    let st = unsafe { BCryptGenRandom(std::ptr::null_mut(), b.as_mut_ptr(), n as u32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
    if st != 0 {
        return Err(std::io::Error::other(format!("BCryptGenRandom failed: {st:#x}")));
    }
    Ok(b)
}

/// A file's or folder's identity on disk: its volume and its 128-bit file id (§7.4, D3).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct FileId {
    pub volume: u64,
    pub id: [u8; 16],
}

/// Opens a path for no access but its attributes, with every sharing flag (§2g), folders included.
pub fn open_for_id(p: &Path) -> std::io::Result<Owned> {
    let w = wide_path(p);
    unsafe {
        let h = CreateFileW(
            w.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            std::ptr::null_mut(),
        );
        if h == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error());
        }
        Ok(Owned(h))
    }
}

pub fn file_id_of_handle(h: HANDLE) -> std::io::Result<FileId> {
    unsafe {
        let mut info: FILE_ID_INFO = std::mem::zeroed();
        if GetFileInformationByHandleEx(h, FileIdInfo, &mut info as *mut _ as *mut c_void, std::mem::size_of::<FILE_ID_INFO>() as u32) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(FileId { volume: info.VolumeSerialNumber, id: info.FileId.Identifier })
    }
}

pub fn file_id(p: &Path) -> std::io::Result<FileId> {
    let h = open_for_id(p)?;
    file_id_of_handle(h.0)
}

/// The final path of an open handle (for showing, and for Node's grants).
pub fn final_path_of_handle(h: HANDLE) -> std::io::Result<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    unsafe {
        let mut buf = vec![0u16; 1024];
        loop {
            let n = GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, FILE_NAME_NORMALIZED);
            if n == 0 {
                return Err(std::io::Error::last_os_error());
            }
            if (n as usize) < buf.len() {
                buf.truncate(n as usize);
                return Ok(crate::paths::plain(&std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf))));
            }
            buf.resize(n as usize + 1, 0);
        }
    }
}

/// The program file of a process, by its pid.
pub fn process_image(pid: u32) -> std::io::Result<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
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
        Ok(std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf)))
    }
}
