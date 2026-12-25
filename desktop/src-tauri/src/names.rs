//! §8 "Names and paths, checked natively": a child name is one name, never a
//! path. No separator, not `.` or `..`, no colon (alternate streams), no
//! trailing dot or space, no device name, nothing Windows cannot hold.

pub fn valid_child_name(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." {
        return false;
    }
    if name.encode_utf16().count() > 255 {
        return false;
    }
    if name.chars().any(|c| (c as u32) < 0x20 || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return false;
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return false;
    }
    !is_device_name(name)
}

/// Whether every program reads this path as this one does: on Windows most drop a dot or a space at a name's end, and
/// take `aux` for a device, so `evil.` shown to one of them is the folder `evil` beside it.
pub fn read_alike(p: &std::path::Path) -> bool {
    cfg!(not(windows)) || p.components().all(|c| !matches!(c, std::path::Component::Normal(n) if !valid_child_name(&n.to_string_lossy())))
}

/// CON, PRN, AUX, NUL, COM0-9, LPT0-9 (and the superscript digits), with or without an extension.
fn is_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    match stem.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" => return true,
        _ => {}
    }
    let chars: Vec<char> = stem.chars().collect();
    if chars.len() == 4 {
        let head: String = chars[..3].iter().collect();
        if (head == "COM" || head == "LPT") && (chars[3].is_ascii_digit() || matches!(chars[3], '¹' | '²' | '³')) {
            return true;
        }
    }
    false
}

/// A staging file's name: `.<destination>.owstage-<16 hex>`. Never listed to the page (§9.11).
pub fn is_staging_name(name: &str) -> bool {
    if let Some(idx) = name.rfind(".owstage-") {
        let tail = &name[idx + ".owstage-".len()..];
        return name.starts_with('.') && tail.len() == 16 && tail.chars().all(|c| c.is_ascii_hexdigit());
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_path_is_read_alike_when_each_of_its_names_is_plain() {
        let alike = |p: &str| read_alike(std::path::Path::new(p));
        #[cfg(windows)]
        {
            assert!(alike(r"\\?\C:\worlds\two words\a.json") && alike(r"\\?\UNC\desk\worlds\salt"));
            assert!([r"\\?\C:\worlds\evil.\a.json", r"\\?\C:\worlds\evil ", r"\\?\C:\aux\a.json"].iter().all(|p| !alike(p)));
        }
        #[cfg(not(windows))]
        assert!(alike("/worlds/evil./aux"));
    }

    #[test]
    fn names() {
        for bad in ["", ".", "..", "a/b", "a\\b", "x:s", "C:", "t.", "t ", "CON", "nul.txt", "COM1", "LPT9.json", "a\u{0}b", "q?"] {
            assert!(!valid_child_name(bad), "{bad:?}");
        }
        for ok in ["a.json", "100% done.json", "a+b", "two words", "Ærwyn öre ✦", ".atlas", "CONSOLE", "COM10"] {
            assert!(valid_child_name(ok), "{ok:?}");
        }
        assert!(is_staging_name(".a.json.owstage-0123456789abcdef"));
        assert!(!is_staging_name("a.json.owstage-0123"));
    }
}
