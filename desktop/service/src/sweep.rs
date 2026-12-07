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

#[cfg(test)]
mod tests {
    use super::*;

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
