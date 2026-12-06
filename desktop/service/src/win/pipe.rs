//! The door on Windows: a named pipe (spec §2b). Kept behind this module and `door.rs`, so another
//! system's door can be added without touching the rest.
//!
//! D1: every instance is made with an explicit protected access list, this user's SID alone.
//! D2: every instance is made with PIPE_REJECT_REMOTE_CLIENTS (tokio's `reject_remote_clients`).
//! D3: the first instance with FILE_FLAG_FIRST_PIPE_INSTANCE; a client opens asking only to be
//!     identified, reads the server's process on that same connection, and checks its program file
//!     by its identity on disk before it sends anything.

use super::sec::{self, SecDesc};
use crate::door::{BoxConn, ConnectError};
use std::path::Path;
use std::time::Duration;
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeServer, PipeMode, ServerOptions};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Storage::FileSystem::SECURITY_IDENTIFICATION;
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;

pub struct PipeDoor {
    name: String,
    sd: Box<SecDesc>,
}

pub enum Bound {
    Listening(PipeDoor, NamedPipeServer),
    /// The name is held by this very program: a second start (§8.8: `already running`, 0).
    AlreadyRunning,
    /// The name is held by another program, or the holder could not be looked at (§8.8, 2).
    Squatter,
}

impl PipeDoor {
    /// Makes the first instance; when the name is already held, looks at the holder as a client would.
    pub async fn bind(name: &str, sid: &str) -> std::io::Result<Bound> {
        let sd = SecDesc::from_sddl(&sec::pipe_sddl(sid))?;
        let door = PipeDoor { name: name.to_string(), sd };
        // A holder that is quitting goes within 5 s (§2h): while the name is held and the holder
        // cannot be looked at, or is gone between the two steps, the name is tried again before
        // the holder is called another program (gate 1, D-N4). A holder seen to be another
        // program twice, 300 ms apart, is one.
        let end = std::time::Instant::now() + Duration::from_secs(6);
        let mut not_ours = 0;
        loop {
            match door.instance(true) {
                Ok(first) => return Ok(Bound::Listening(door, first)),
                Err(e) if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) || e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) => {
                    match connect_checked(name, &crate::paths::own_exe(), Duration::from_secs(3)).await {
                        Ok(_) => return Ok(Bound::AlreadyRunning),
                        Err(ConnectError::NotOurs) => {
                            not_ours += 1;
                            if not_ours >= 2 {
                                return Ok(Bound::Squatter);
                            }
                        }
                        Err(_) => not_ours = 0,
                    }
                }
                Err(e) => return Err(e),
            }
            if std::time::Instant::now() >= end {
                return Ok(Bound::Squatter);
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
    }

    /// One more instance, with the same access list and flags (D1, D2).
    pub fn instance(&self, first: bool) -> std::io::Result<NamedPipeServer> {
        let mut opts = ServerOptions::new();
        opts.first_pipe_instance(first)
            .reject_remote_clients(true)
            .access_inbound(true)
            .access_outbound(true)
            .pipe_mode(PipeMode::Byte)
            .in_buffer_size(65536)
            .out_buffer_size(65536);
        // SAFETY: the attributes point at a descriptor this door keeps alive.
        unsafe { opts.create_with_security_attributes_raw(&self.name, &self.sd.attrs as *const _ as *mut std::ffi::c_void) }
    }

    /// Accepts connections for ever, handing each to `tx`. The next instance is made before a
    /// connected one is handed on, so the name is never free.
    pub async fn serve(self, mut current: NamedPipeServer, tx: tokio::sync::mpsc::UnboundedSender<BoxConn>) {
        loop {
            if current.connect().await.is_err() {
                match self.instance(false) {
                    Ok(next) => current = next,
                    Err(_) => {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    }
                }
                continue;
            }
            let next = loop {
                match self.instance(false) {
                    Ok(n) => break n,
                    Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                }
            };
            let conn = std::mem::replace(&mut current, next);
            if tx.send(Box::new(conn)).is_err() {
                return;
            }
        }
    }
}

/// Opens the door as a client and checks that the server's program file is `expected` (D3). Nothing
/// is sent before the check passes. A busy pipe is waited on, up to `wait`.
pub async fn connect_checked(name: &str, expected: &Path, wait: Duration) -> Result<BoxConn, ConnectError> {
    let end = std::time::Instant::now() + wait;
    let client = loop {
        let mut opts = ClientOptions::new();
        // tokio adds SECURITY_SQOS_PRESENT whenever flags are set
        opts.security_qos_flags(SECURITY_IDENTIFICATION);
        match opts.open(name) {
            Ok(c) => break c,
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && std::time::Instant::now() < end => {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            Err(e) if e.raw_os_error() == Some(ERROR_FILE_NOT_FOUND as i32) => return Err(ConnectError::NotRunning),
            // our own door never refuses this user: a holder that does is another program (gate 1, D-N2)
            Err(e) if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) => return Err(ConnectError::NotOurs),
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) => return Err(ConnectError::Other(e)),
            Err(e) => return Err(ConnectError::Other(e)),
        }
    };
    use std::os::windows::io::AsRawHandle;
    let h = client.as_raw_handle() as HANDLE;
    if !server_is(h, expected) {
        return Err(ConnectError::NotOurs);
    }
    Ok(Box::new(client))
}

/// Whether the pipe server on this connection runs the program file `expected`, by its identity
/// on disk. Any step that fails is a no.
fn server_is(h: HANDLE, expected: &Path) -> bool {
    let mut pid = 0u32;
    if unsafe { GetNamedPipeServerProcessId(h, &mut pid) } == 0 || pid == 0 {
        return false;
    }
    let Ok(image) = sec::process_image(pid) else { return false };
    match (sec::file_id(&image), sec::file_id(expected)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Test build: the access list of each of `n` instances, read back from client connections held
/// open together (S3, D1). Each connection is checked as every client checks (D3) and sends nothing.
pub async fn read_back_dacls(name: &str, n: usize) -> Vec<Result<String, String>> {
    use std::os::windows::io::AsRawHandle;
    let mut held = Vec::new();
    let mut out = Vec::new();
    for _ in 0..n {
        let mut opts = ClientOptions::new();
        opts.security_qos_flags(SECURITY_IDENTIFICATION);
        let mut tries = 0;
        let c = loop {
            match opts.open(name) {
                Ok(c) => break Ok(c),
                Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && tries < 200 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(10)).await
                }
                Err(e) => break Err(e),
            }
        };
        match c {
            Ok(c) => {
                let h = c.as_raw_handle() as HANDLE;
                out.push(sec::dacl_sddl_of_handle(h).map_err(|e| e.to_string()));
                held.push(c);
            }
            Err(e) => out.push(Err(e.to_string())),
        }
    }
    drop(held);
    out
}
