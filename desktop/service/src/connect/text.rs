//! A settings file's text as it was: its encoding, a leading byte order mark and its line endings
//! are kept (§2l).

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Enc {
    Utf8,
    Utf16Le,
    Utf16Be,
}

#[derive(Clone, Debug)]
pub struct Text {
    pub text: String,
    pub enc: Enc,
    pub bom: bool,
    /// The file's line ending: the first one found, else "\n".
    pub eol: &'static str,
}

pub fn decode(b: &[u8]) -> Option<Text> {
    let (enc, bom, body) = if b.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (Enc::Utf8, true, &b[3..])
    } else if b.starts_with(&[0xFF, 0xFE]) {
        (Enc::Utf16Le, true, &b[2..])
    } else if b.starts_with(&[0xFE, 0xFF]) {
        (Enc::Utf16Be, true, &b[2..])
    } else {
        (Enc::Utf8, false, b)
    };
    let text = match enc {
        Enc::Utf8 => String::from_utf8(body.to_vec()).ok()?,
        Enc::Utf16Le | Enc::Utf16Be => {
            if body.len() % 2 != 0 {
                return None;
            }
            let u: Vec<u16> = body
                .chunks(2)
                .map(|c| if enc == Enc::Utf16Le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
                .collect();
            String::from_utf16(&u).ok()?
        }
    };
    let eol = match text.find('\n') {
        Some(i) if i > 0 && text.as_bytes()[i - 1] == b'\r' => "\r\n",
        _ => "\n",
    };
    Some(Text { text, enc, bom, eol })
}

pub fn encode(t: &Text, s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    match t.enc {
        Enc::Utf8 => {
            if t.bom {
                out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            }
            out.extend_from_slice(s.as_bytes());
        }
        Enc::Utf16Le | Enc::Utf16Be => {
            if t.bom {
                out.extend_from_slice(if t.enc == Enc::Utf16Le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
            }
            for u in s.encode_utf16() {
                out.extend_from_slice(&if t.enc == Enc::Utf16Le { u.to_le_bytes() } else { u.to_be_bytes() });
            }
        }
    }
    out
}

/// Writes every line ending of `s` (which uses "\n") as `eol`.
pub fn with_eol(s: &str, eol: &str) -> String {
    if eol == "\n" {
        s.to_string()
    } else {
        s.replace("\r\n", "\n").replace('\n', eol)
    }
}

pub fn new_text() -> Text {
    Text { text: String::new(), enc: Enc::Utf8, bom: false, eol: "\n" }
}
