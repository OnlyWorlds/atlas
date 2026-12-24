//! The watch on a held folder (spec §2g): every change in it, with everything in it, reported as
//! paths relative to the folder with `/` between their parts. The folder is opened with read,
//! write and delete sharing. An overflow is reported in either of the two ways Windows gives it
//! (no bytes returned, or ERROR_NOTIFY_ENUM_DIR).

use super::sec::{self, wide_path, FileId, Owned};
use std::ffi::c_void;
use std::path::Path;
use tokio::sync::mpsc::UnboundedSender;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::System::IO::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Added,
    Removed,
    Modified,
    RenamedOld,
    RenamedNew,
}

#[derive(Debug, Clone)]
pub enum WatchEvent {
    /// `reparse`: the item is a link or another reparse point (its attributes say so).
    Change { rel: String, action: Action, is_dir: bool, reparse: bool },
    Overflow,
    /// The watch ended by itself (its folder gone, a drive taken out).
    Ended,
}

pub struct Watch {
    stop: Owned,
    thread: Option<std::thread::JoinHandle<()>>,
    pub id: FileId,
}

impl Watch {
    pub fn start(folder: &Path, tx: UnboundedSender<WatchEvent>) -> std::io::Result<Watch> {
        let w = wide_path(folder);
        let h = unsafe {
            CreateFileW(
                w.as_ptr(),
                FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
                std::ptr::null_mut(),
            )
        };
        if h == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error());
        }
        let dir = Owned(h);
        let id = sec::file_id_of_handle(dir.0)?;
        let stop = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
        if stop.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let stop = Owned(stop);
        let stop_raw = stop.0 as usize;
        // the first read is posted before start() returns, so the watch is live before any read of the folder
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<std::io::Result<()>>();
        let thread = std::thread::spawn(move || run(dir, stop_raw as HANDLE, tx, ready_tx));
        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Watch { stop, thread: Some(thread), id }),
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(_) => Err(std::io::Error::other("watch thread ended")),
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        unsafe { SetEvent(self.stop.0) };
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

// Attributes too: a link made in a file's place is made first and its reparse point set after, and
// only that second change tells the watch it is a link (gate 1, D-M1).
const FILTER: u32 = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_ATTRIBUTES;

fn run(dir: Owned, stop: HANDLE, tx: UnboundedSender<WatchEvent>, ready: std::sync::mpsc::Sender<std::io::Result<()>>) {
    let mut buf = vec![0u64; 64 * 1024 / 8]; // aligned to 8
    let ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    if ev.is_null() {
        let _ = ready.send(Err(std::io::Error::last_os_error()));
        return;
    }
    let ev = Owned(ev);
    let mut first = Some(ready);
    loop {
        let mut ov: OVERLAPPED = unsafe { std::mem::zeroed() };
        ov.hEvent = ev.0;
        unsafe { ResetEvent(ev.0) };
        let ok = unsafe {
            ReadDirectoryChangesExW(
                dir.0,
                buf.as_mut_ptr() as *mut c_void,
                (buf.len() * 8) as u32,
                1,
                FILTER,
                std::ptr::null_mut(),
                &mut ov,
                None,
                ReadDirectoryNotifyExtendedInformation,
            )
        };
        if ok == 0 {
            let e = std::io::Error::last_os_error();
            if let Some(r) = first.take() {
                let _ = r.send(Err(e));
            } else {
                let _ = tx.send(WatchEvent::Ended);
            }
            return;
        }
        if let Some(r) = first.take() {
            let _ = r.send(Ok(()));
        }
        let handles = [ev.0, stop];
        let w = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
        if w != WAIT_OBJECT_0 {
            unsafe {
                CancelIoEx(dir.0, &ov);
                let mut n = 0u32;
                GetOverlappedResult(dir.0, &ov, &mut n, 1);
            }
            return;
        }
        let mut n = 0u32;
        let got = unsafe { GetOverlappedResult(dir.0, &ov, &mut n, 0) };
        if got == 0 {
            let e = unsafe { GetLastError() };
            if e == ERROR_NOTIFY_ENUM_DIR {
                let _ = tx.send(WatchEvent::Overflow);
                continue;
            }
            let _ = tx.send(WatchEvent::Ended);
            return;
        }
        if n == 0 {
            let _ = tx.send(WatchEvent::Overflow);
            continue;
        }
        let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr() as *const u8, n as usize) };
        for change in changes(bytes) {
            let _ = tx.send(change);
        }
    }
}

/// The changes in what one read answered. Windows puts each notice on a step of 4 bytes, and the notice's own
/// numbers of 8 bytes ask for a step of 8: so each field is read where it lies, never through a reference.
fn changes(bytes: &[u8]) -> Vec<WatchEvent> {
    let mut out = vec![];
    let mut off = 0usize;
    // the notice up to its name; a last one that does not fit is none
    while off + std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, FileName) <= bytes.len() {
        let info = unsafe { bytes.as_ptr().add(off) } as *const FILE_NOTIFY_EXTENDED_INFORMATION;
        macro_rules! field {
            ($name:ident) => {
                unsafe { std::ptr::addr_of!((*info).$name).read_unaligned() }
            };
        }
        let from = off + std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, FileName);
        let Some(name) = bytes.get(from..from + field!(FileNameLength) as usize) else { break };
        let name: Vec<u16> = name.chunks_exact(2).map(|c| u16::from_ne_bytes([c[0], c[1]])).collect();
        let name = String::from_utf16_lossy(&name);
        let action = match field!(Action) {
            FILE_ACTION_ADDED => Some(Action::Added),
            FILE_ACTION_REMOVED => Some(Action::Removed),
            FILE_ACTION_MODIFIED => Some(Action::Modified),
            FILE_ACTION_RENAMED_OLD_NAME => Some(Action::RenamedOld),
            FILE_ACTION_RENAMED_NEW_NAME => Some(Action::RenamedNew),
            _ => None,
        };
        if let Some(action) = action {
            let attributes = field!(FileAttributes);
            let is_dir = attributes & FILE_ATTRIBUTE_DIRECTORY != 0;
            let reparse = attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0;
            out.push(WatchEvent::Change { rel: name.replace('\\', "/"), action, is_dir, reparse });
        }
        match field!(NextEntryOffset) {
            0 => break,
            next => off += next as usize,
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One notice, as Windows lays it out, ending on a step of 4 bytes.
    fn notice(name: &str, action: u32, attributes: u32, last: bool) -> Vec<u8> {
        let name: Vec<u8> = name.encode_utf16().flat_map(u16::to_ne_bytes).collect();
        let at = std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, FileName);
        let mut b = vec![0u8; (at + name.len()).next_multiple_of(4)];
        let mut put = |off: usize, v: u32| b[off..off + 4].copy_from_slice(&v.to_ne_bytes());
        put(std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, Action), action);
        put(std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, FileAttributes), attributes);
        put(std::mem::offset_of!(FILE_NOTIFY_EXTENDED_INFORMATION, FileNameLength), name.len() as u32);
        b[at..at + name.len()].copy_from_slice(&name);
        let whole = b.len() as u32;
        b[..4].copy_from_slice(&(if last { 0 } else { whole }).to_ne_bytes());
        b
    }

    /// Each notice begins where the one before it ended, on a step of 4 and not of 8.
    #[test]
    fn a_notice_on_a_step_of_four_is_read() {
        let mut bytes = vec![];
        let mut odd = 0;
        for (i, name) in ["elements\\a.json", "ab", "world.json", "abc", "elements\\zone"].iter().enumerate() {
            odd += usize::from(bytes.len() % 8 == 4);
            bytes.extend(notice(name, FILE_ACTION_MODIFIED, if i == 4 { FILE_ATTRIBUTE_DIRECTORY } else { 0 }, i == 4));
        }
        assert!(odd > 0, "no notice of this test lies on a step of 4 alone");
        // on a step of 8, as the watch's own buffer is
        let mut held = vec![0u64; bytes.len().div_ceil(8)];
        let held = unsafe { std::slice::from_raw_parts_mut(held.as_mut_ptr() as *mut u8, bytes.len()) };
        held.copy_from_slice(&bytes);
        let got: Vec<(String, bool)> = changes(held).into_iter().map(|e| match e {
            WatchEvent::Change { rel, action: Action::Modified, is_dir, .. } => (rel, is_dir),
            other => panic!("{other:?}"),
        }).collect();
        let want = [("elements/a.json", false), ("ab", false), ("world.json", false), ("abc", false), ("elements/zone", true)];
        assert_eq!(got, want.map(|(n, d)| (n.to_string(), d)));
    }

    /// A notice cut off by the end of what was answered is no reason to read past it.
    #[test]
    fn a_notice_cut_off_is_none() {
        let whole = notice("world.json", FILE_ACTION_MODIFIED, 0, true);
        assert!(changes(&whole[..whole.len() - 8]).is_empty());
        assert!(changes(&whole[..20]).is_empty());
        assert!(changes(&[]).is_empty());
    }
}
