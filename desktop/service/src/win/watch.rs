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
        let mut off = 0usize;
        loop {
            let info = unsafe { &*(bytes.as_ptr().add(off) as *const FILE_NOTIFY_EXTENDED_INFORMATION) };
            let name_len = info.FileNameLength as usize / 2;
            let name_ptr = std::ptr::addr_of!(info.FileName) as *const u16;
            let name = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(name_ptr, name_len) });
            let action = match info.Action {
                FILE_ACTION_ADDED => Some(Action::Added),
                FILE_ACTION_REMOVED => Some(Action::Removed),
                FILE_ACTION_MODIFIED => Some(Action::Modified),
                FILE_ACTION_RENAMED_OLD_NAME => Some(Action::RenamedOld),
                FILE_ACTION_RENAMED_NEW_NAME => Some(Action::RenamedNew),
                _ => None,
            };
            if let Some(action) = action {
                let is_dir = info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0;
                let reparse = info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0;
                let _ = tx.send(WatchEvent::Change { rel: name.replace('\\', "/"), action, is_dir, reparse });
            }
            if info.NextEntryOffset == 0 {
                break;
            }
            off += info.NextEntryOffset as usize;
        }
    }
}
