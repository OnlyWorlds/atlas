//! Small things everyone uses: instants on the door (spec §7.9), and JSON helpers.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// An instant in UTC with milliseconds: `2026-11-22T21:04:07.120Z`.
pub fn iso(t: SystemTime) -> String {
    let d = t.duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    let ms_total = d.as_millis() as i64;
    let secs = ms_total.div_euclid(1000);
    let ms = ms_total.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (y, m, dd) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y,
        m,
        dd,
        sod / 3600,
        (sod % 3600) / 60,
        sod % 60,
        ms
    )
}

pub fn now_iso() -> String {
    iso(SystemTime::now())
}

/// Reads an instant as `iso` writes it (a few looser forms are taken too: no milliseconds, or more digits).
pub fn parse_iso(s: &str) -> Option<SystemTime> {
    let b = s.as_bytes();
    if b.len() < 20 || !s.ends_with('Z') {
        return None;
    }
    let num = |a: usize, n: usize| -> Option<i64> { s.get(a..a + n)?.parse::<i64>().ok() };
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 2)?, num(8, 2)?, num(11, 2)?, num(14, 2)?, num(17, 2)?);
    let mut ms = 0i64;
    if b[19] == b'.' {
        let frac = &s[20..s.len() - 1];
        if frac.is_empty() || !frac.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let f3: String = frac.chars().chain("000".chars()).take(3).collect();
        ms = f3.parse().ok()?;
    } else if b.len() != 20 {
        return None;
    }
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    let days = days_from_civil(y, mo as u32, d as u32);
    let total_ms = ((days * 86_400 + h * 3600 + mi * 60 + se) * 1000) + ms;
    if total_ms < 0 {
        return None;
    }
    Some(UNIX_EPOCH + Duration::from_millis(total_ms as u64))
}

// Howard Hinnant's civil calendar algorithms.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = if m > 2 { m - 3 } else { m + 9 } as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Time left until an instant, zero when it has passed.
pub fn until(t: SystemTime) -> Duration {
    t.duration_since(SystemTime::now()).unwrap_or(Duration::ZERO)
}

/// Compares two byte strings in constant time for their length (D4).
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    // keep the compiler from shortcutting the loop
    std::hint::black_box(diff) == 0
}

/// A name, title or version as a person reads it (spec §2j): control, direction and invisible
/// characters as `\u` escapes, line breaks as spaces, cut at 80 characters with `…`.
pub fn shown_text(s: &str) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    let mut chars = s.chars().peekable();
    let mut pieces: Vec<String> = Vec::new();
    while let Some(c) = chars.next() {
        let piece = match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                " ".to_string()
            }
            '\n' | '\u{2028}' | '\u{2029}' | '\u{85}' | '\u{0b}' | '\u{0c}' => " ".to_string(),
            c if is_hidden(c) => {
                let mut b = [0u16; 2];
                c.encode_utf16(&mut b).iter().map(|u| format!("\\u{:04x}", u)).collect()
            }
            c => c.to_string(),
        };
        pieces.push(piece);
    }
    for p in pieces {
        if count >= 80 {
            out.push('…');
            return out;
        }
        out.push_str(&p);
        count += 1;
    }
    out
}

fn is_hidden(c: char) -> bool {
    let u = c as u32;
    c.is_control()
        || matches!(u,
            0x00AD | 0x034F | 0x061C | 0x115F | 0x1160 | 0x17B4 | 0x17B5 | 0x180B..=0x180F
            | 0x200B..=0x200F | 0x202A..=0x202E | 0x2060..=0x206F | 0x3164 | 0xFE00..=0xFE0F
            | 0xFEFF | 0xFFA0 | 0xFFF0..=0xFFFB | 0x1D173..=0x1D17A | 0xE0000..=0xE0FFF)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn iso_round_trip() {
        let t = parse_iso("2026-11-22T21:04:07.120Z").unwrap();
        assert_eq!(iso(t), "2026-11-22T21:04:07.120Z");
        assert_eq!(iso(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        assert!(parse_iso("2026-11-22 21:04:07Z").is_none());
    }
    #[test]
    fn shown() {
        assert_eq!(shown_text("a\nb"), "a b");
        assert_eq!(shown_text("a\u{202e}b"), "a\\u202eb");
        let long: String = std::iter::repeat('x').take(90).collect();
        assert_eq!(shown_text(&long).chars().count(), 81);
        assert!(shown_text(&long).ends_with('…'));
    }
    #[test]
    fn constant_time() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"ab"));
    }
}
