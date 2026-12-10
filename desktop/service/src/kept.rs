//! The service's own files in its data folder (spec §8.2, S12): the held list, the *Allow always*
//! list and the stopped state. Each is written as a copy and swapped in, before the request that
//! changed it is answered. A file that does not read at a start is set aside under another name.
//! Also the data folder itself, the token (D4) and the test build's pause points (§8.3).

use crate::paths;
use crate::switches::Switches;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct HeldList {
    pub worlds: Vec<HeldEntry>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct HeldEntry {
    /// The path as given, kept for showing.
    pub folder: String,
    pub id: Option<String>,
    pub name: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct AllowList {
    pub always: Vec<AlwaysEntry>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AlwaysEntry {
    pub name: String,
    pub world: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct StoppedState {
    pub stopped: bool,
}

#[derive(Clone)]
pub struct Kept {
    pub dir: PathBuf,
    pub pause: Vec<String>,
}

pub enum Loaded<T> {
    Absent,
    Read(T),
    /// It did not read: set aside under this name.
    SetAside(String),
}

impl Kept {
    pub fn new(dir: PathBuf, sw: &Switches) -> Kept {
        Kept { dir, pause: sw.pause.clone() }
    }

    pub fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    /// Waits at a pause point until `go-<point>` exists in the data folder, then deletes it (§8.3).
    pub fn pause_at(&self, point: &str) {
        pause_at(&self.dir, &self.pause, point)
    }

    pub fn load<T: for<'de> Deserialize<'de>>(&self, name: &str) -> Loaded<T> {
        let p = self.path(name);
        match std::fs::read(&p) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Loaded::Absent,
            Err(_) => Loaded::SetAside(self.set_aside(name)),
            Ok(bytes) => match serde_json::from_slice::<T>(&bytes) {
                Ok(v) => Loaded::Read(v),
                Err(_) => Loaded::SetAside(self.set_aside(name)),
            },
        }
    }

    fn set_aside(&self, name: &str) -> String {
        let stamp = crate::util::now_iso().replace([':', '.'], "-");
        let aside = format!("{name}.unreadable-{stamp}");
        if std::fs::rename(self.path(name), self.path(&aside)).is_err() {
            // could not even move it: say so under its own name
            return name.to_string();
        }
        aside
    }

    /// Writes a kept file whole: a copy beside it, then swapped in over the old one.
    pub fn save<T: Serialize>(&self, name: &str, v: &T) -> std::io::Result<()> {
        let text = serde_json::to_vec_pretty(v).map_err(std::io::Error::other)?;
        // unique to this process: two writers at once never share one temporary file (gate 1, B-S3)
        let tmp = self.path(&format!("{name}.{}.tmp", std::process::id()));
        {
            use std::io::Write;
            // made with this user's protected access list, whatever the data folder passes on (gate 1, D-N1)
            let _ = std::fs::remove_file(&tmp);
            #[cfg(windows)]
            let mut f = crate::win::sec::create_new_protected(&tmp, &crate::win::sec::user_sid()?)?;
            #[cfg(not(windows))]
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(&text)?;
            f.sync_all()?;
        }
        self.pause_at("state-temp-written");
        if let Err(e) = replace_file(&tmp, &self.path(name)) {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
        self.pause_at("state-swapped");
        Ok(())
    }
}

pub fn pause_at(dir: &Path, points: &[String], point: &str) {
    if !points.iter().any(|p| p == point) {
        return;
    }
    let go = dir.join(format!("go-{point}"));
    // `go-all` releases every pause and stays: a test's way out on any exit, so a fault fails it
    // instead of leaving a worker in this loop that its runtime's shutdown waits on forever (2026-12-09)
    let all = dir.join("go-all");
    crate::logln!("pause {point}");
    loop {
        if all.exists() {
            return;
        }
        if go.exists() {
            let _ = std::fs::remove_file(&go);
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Swaps `from` in over `to` in one step (a rename that replaces, written through).
#[cfg(windows)]
pub fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    use crate::win::sec::wide_path;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH};
    let (a, b) = (wide_path(from), wide_path(to));
    if unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
#[cfg(not(windows))]
pub fn replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::rename(from, to)
}

/// Makes the data folder, closed to everyone but this user, if it is not there (§8.2).
pub fn ensure_data_dir(dir: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        let sid = crate::win::sec::user_sid()?;
        crate::win::sec::create_dir_protected(dir, &sid)
    }
    #[cfg(not(windows))]
    {
        std::fs::create_dir_all(dir)
    }
}

/// The token's text is 64 lower-case hexadecimal characters, and nothing else (D4).
pub fn token_ok(text: &[u8]) -> bool {
    text.len() == 64 && text.iter().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
}

pub enum TokenError {
    /// There, but unreadable or not exactly 64 lower-case hex characters: the service will not start.
    Unusable,
}

/// The service's token: made the first time (after the pipe is held), never made over another.
pub fn service_token(dir: &Path, pause: &[String]) -> Result<Vec<u8>, TokenError> {
    let p = dir.join(paths::TOKEN);
    match std::fs::read(&p) {
        Ok(b) if token_ok(&b) => return Ok(b),
        Ok(_) => return Err(TokenError::Unusable),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(TokenError::Unusable),
    }
    #[cfg(windows)]
    {
        let sid = crate::win::sec::user_sid().map_err(|_| TokenError::Unusable)?;
        let bytes = crate::win::sec::random_bytes(32).map_err(|_| TokenError::Unusable)?;
        let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let mut f = crate::win::sec::create_new_protected(&p, &sid).map_err(|_| TokenError::Unusable)?;
        use std::io::Write;
        f.write_all(hex.as_bytes()).map_err(|_| TokenError::Unusable)?;
        f.sync_all().map_err(|_| TokenError::Unusable)?;
        drop(f);
        pause_at(dir, pause, "token-written");
        Ok(hex.into_bytes())
    }
    #[cfg(not(windows))]
    {
        let _ = pause;
        Err(TokenError::Unusable)
    }
}

/// A client's reading of the token: None when it is not (yet) there or not usable.
pub fn client_token(dir: &Path) -> Option<String> {
    let b = std::fs::read(dir.join(paths::TOKEN)).ok()?;
    if token_ok(&b) {
        String::from_utf8(b).ok()
    } else {
        None
    }
}

/// What the kept state says about stopped, for `status` with no door (§8.4): true when it cannot be read.
pub fn kept_says_stopped(dir: &Path) -> bool {
    match std::fs::read(dir.join(paths::STOPPED)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => true,
        Ok(b) => match serde_json::from_slice::<StoppedState>(&b) {
            Ok(s) => s.stopped,
            Err(_) => true,
        },
    }
}
