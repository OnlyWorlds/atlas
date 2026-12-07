//! The sweep (bundle job §2c): at each start, every file beside this program named
//! `onlyworlds-service.exe.old-<n>` or `node.exe.old-<n>` (`<n>` digits only) that nothing holds is
//! deleted; one still held (a bridge an AI app runs from it) is left for a later start. No other
//! file is touched. The installer renames a held program file aside under these names.

use std::path::Path;

const ASIDE: [&str; 2] = ["onlyworlds-service.exe.old-", "node.exe.old-"];

/// Whether `name` is a program file the installer renamed aside: one of the two names, `.old-`,
/// then one digit or more and nothing else.
pub fn is_aside(name: &str) -> bool {
    ASIDE.iter().any(|base| name.strip_prefix(base).map(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())).unwrap_or(false))
}

/// Deletes each file renamed aside in `dir` that nothing holds; names each one deleted or left.
pub fn sweep(dir: &Path) -> Vec<(String, bool)> {
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    let mut names: Vec<String> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| is_aside(n))
        .collect();
    names.sort();
    for n in names {
        match std::fs::remove_file(dir.join(&n)) {
            Ok(()) => {
                crate::logln!("sweep: deleted {n}");
                out.push((n, true));
            }
            Err(e) => {
                crate::logln!("sweep: left {n} (held: {e})");
                out.push((n, false));
            }
        }
    }
    out
}

/// The kept files written through `<name>.<pid>.tmp` (kept.rs, Kept::save).
const KEPT: [&str; 4] = [crate::paths::HELD, crate::paths::ALLOW, crate::paths::STOPPED, crate::connect::reconnect::FILE];

/// The writer's pid of a kept file's temporary file, `<kept file>.<pid>.tmp` (`<pid>` digits only).
pub fn tmp_pid(name: &str) -> Option<u32> {
    let rest = name.strip_suffix(".tmp")?;
    let (base, pid) = rest.rsplit_once('.')?;
    if pid.is_empty() || !pid.bytes().all(|b| b.is_ascii_digit()) || !KEPT.contains(&base) {
        return None;
    }
    pid.parse().ok()
}

/// Gate 2, note 3: a kept file's temporary file left by a process killed mid-write is removed at
/// the next start when no process of that id is running (`alive`), and the log names it; one whose
/// writer may still be running is left. No other file is touched.
pub fn sweep_kept_tmp(data_dir: &Path, alive: &dyn Fn(u32) -> bool) -> Vec<(String, bool)> {
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(data_dir) else { return out };
    let mut found: Vec<(String, u32)> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            tmp_pid(&n).map(|pid| (n, pid))
        })
        .collect();
    found.sort();
    for (n, pid) in found {
        // this process's own, or a writer that may still be running: left
        if pid == std::process::id() || alive(pid) {
            crate::logln!("sweep: left {n} (process {pid} is running)");
            out.push((n, false));
            continue;
        }
        match std::fs::remove_file(data_dir.join(&n)) {
            Ok(()) => {
                crate::logln!("sweep: deleted {n} (left by process {pid}, no longer running)");
                out.push((n, true));
            }
            Err(e) => {
                crate::logln!("sweep: left {n} ({e})");
                out.push((n, false));
            }
        }
    }
    out
}

/// Whether a process of this id is running: it opens for a query and has not exited. One that
/// cannot be opened for want of access is running (another user's); one that is not there is not.
#[cfg(windows)]
pub fn process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code) != 0;
        CloseHandle(h);
        !ok || code == STILL_ACTIVE
    }
}
#[cfg(not(windows))]
pub fn process_alive(_pid: u32) -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn g2_n3_a_dead_writer_s_temporary_file_goes_a_live_one_s_stays() {
        let d = crate::tests_anywhere::temp("sweeptmp");
        // pid 4000000 is no process (pids are multiples of 4 well below it here); 1234 is taken as alive
        for n in ["held.json.4000000.tmp", "reconnect.json.4000000.tmp", "allow.json.1234.tmp", "held.json.tmp", "notes.4000000.tmp", "held.json.12a.tmp", "token.4000000.tmp"] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        let alive = |pid: u32| pid == 1234;
        let r = sweep_kept_tmp(&d, &alive);
        assert_eq!(r, vec![
            ("allow.json.1234.tmp".to_string(), false),
            ("held.json.4000000.tmp".to_string(), true),
            ("reconnect.json.4000000.tmp".to_string(), true),
        ]);
        for gone in ["held.json.4000000.tmp", "reconnect.json.4000000.tmp"] {
            assert!(!d.join(gone).exists(), "{gone} removed");
        }
        for kept in ["allow.json.1234.tmp", "held.json.tmp", "notes.4000000.tmp", "held.json.12a.tmp", "token.4000000.tmp"] {
            assert!(d.join(kept).exists(), "{kept} untouched");
        }
    }

    #[test]
    fn g2_n3_this_process_is_alive_and_no_process_is_not() {
        assert!(process_alive(std::process::id()));
        assert!(!process_alive(4_000_000));
    }

    #[test]
    fn only_the_two_names_with_digits() {
        for yes in ["onlyworlds-service.exe.old-1", "node.exe.old-2", "node.exe.old-10"] {
            assert!(is_aside(yes), "{yes}");
        }
        for no in ["onlyworlds-service.exe.older", "notes.old-1", "node.exe.old-", "node.exe.old-1a", "node.exe.old--1", "x-node.exe.old-1", "onlyworlds-service.exe", "node.exe", "onlyworlds-service.mjs.old-1", "NODE.EXE.old-1"] {
            assert!(!is_aside(no), "{no}");
        }
    }

    #[test]
    fn deletes_the_free_and_touches_nothing_else() {
        let d = crate::tests_anywhere::temp("sweep");
        for n in ["node.exe.old-2", "onlyworlds-service.exe.older", "notes.old-1"] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        std::fs::create_dir_all(d.join("onlyworlds-service.exe.old-3")).unwrap();
        let r = sweep(&d);
        assert_eq!(r, vec![("node.exe.old-2".to_string(), true)]);
        assert!(!d.join("node.exe.old-2").exists());
        for n in ["onlyworlds-service.exe.older", "notes.old-1", "onlyworlds-service.exe.old-3"] {
            assert!(d.join(n).exists(), "{n} untouched");
        }
    }
}
