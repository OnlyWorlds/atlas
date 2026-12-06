//! Finding a lone surrogate (a `\ud800` escape with no pair) in a JSON text, and where it sits
//! (§2c): the Rust side cannot carry such a string as sent, so the request is refused.

#[derive(Clone, Debug, PartialEq)]
pub enum Seg {
    Key(String),
    Index(usize),
}

/// The path of the first string (a value or a key) that holds a lone surrogate, if any.
pub fn find(raw: &str) -> Option<Vec<Seg>> {
    let b = raw.as_bytes();
    let mut i = 0;
    // a stack of containers: for objects, the current key; for arrays, the index
    let mut stack: Vec<(bool, Option<String>, usize)> = vec![];
    let mut expect_key = false;
    while i < b.len() {
        match b[i] {
            b'{' => {
                stack.push((true, None, 0));
                expect_key = true;
                i += 1;
            }
            b'[' => {
                stack.push((false, None, 0));
                expect_key = false;
                i += 1;
            }
            b'}' | b']' => {
                stack.pop();
                i += 1;
            }
            b',' => {
                if let Some(top) = stack.last_mut() {
                    if top.0 {
                        expect_key = true;
                    } else {
                        top.2 += 1;
                    }
                }
                i += 1;
            }
            b':' => {
                expect_key = false;
                i += 1;
            }
            b'"' => {
                let (s, lone, next) = read_string(b, i + 1);
                let is_key = expect_key && stack.last().map(|t| t.0).unwrap_or(false);
                if is_key {
                    if let Some(top) = stack.last_mut() {
                        top.1 = Some(s.clone());
                    }
                }
                if lone {
                    let mut path: Vec<Seg> = stack
                        .iter()
                        .filter_map(|(obj, key, idx)| if *obj { key.clone().map(Seg::Key) } else { Some(Seg::Index(*idx)) })
                        .collect();
                    if is_key {
                        path.pop();
                        path.push(Seg::Key(s));
                    }
                    return Some(path);
                }
                i = next;
            }
            _ => i += 1,
        }
    }
    None
}

/// Reads a JSON string from just after its opening quote: its text (lossy), whether it holds a
/// lone surrogate escape, and the index after its closing quote.
fn read_string(b: &[u8], mut i: usize) -> (String, bool, usize) {
    let mut out: Vec<u16> = vec![];
    let mut lone = false;
    let mut raw_start = i;
    let mut text = String::new();
    let hex = |b: &[u8], at: usize| -> Option<u16> {
        let s = std::str::from_utf8(b.get(at..at + 4)?).ok()?;
        u16::from_str_radix(s, 16).ok()
    };
    while i < b.len() {
        match b[i] {
            b'"' => {
                text.push_str(&String::from_utf8_lossy(&b[raw_start..i]));
                text.push_str(&String::from_utf16_lossy(&out));
                return (text, lone, i + 1);
            }
            b'\\' if i + 1 < b.len() => {
                text.push_str(&String::from_utf8_lossy(&b[raw_start..i]));
                if b[i + 1] == b'u' {
                    if let Some(u) = hex(b, i + 2) {
                        if (0xD800..0xDC00).contains(&u) {
                            let paired = b.get(i + 6) == Some(&b'\\') && b.get(i + 7) == Some(&b'u') && hex(b, i + 8).map(|l| (0xDC00..0xE000).contains(&l)).unwrap_or(false);
                            if paired {
                                out.push(u);
                                out.push(hex(b, i + 8).unwrap());
                                i += 12;
                            } else {
                                lone = true;
                                i += 6;
                            }
                        } else if (0xDC00..0xE000).contains(&u) {
                            lone = true;
                            i += 6;
                        } else {
                            out.push(u);
                            i += 6;
                        }
                    } else {
                        i += 2;
                    }
                } else {
                    i += 2;
                }
                text.push_str(&String::from_utf16_lossy(&out));
                out.clear();
                raw_start = i;
            }
            _ => i += 1,
        }
    }
    (text, lone, i)
}

/// The text with every lone surrogate escape replaced by U+FFFD, so the rest can be read.
pub fn mend(raw: &str) -> String {
    let b = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    let hex = |at: usize| -> Option<u16> {
        let s = std::str::from_utf8(b.get(at..at + 4)?).ok()?;
        u16::from_str_radix(s, 16).ok()
    };
    let mut last = 0;
    while i + 5 < b.len() + 0 && i < b.len() {
        if b[i] == b'\\' {
            if b.get(i + 1) == Some(&b'u') {
                if let Some(u) = hex(i + 2) {
                    let lone = if (0xD800..0xDC00).contains(&u) {
                        !(b.get(i + 6) == Some(&b'\\') && b.get(i + 7) == Some(&b'u') && hex(i + 8).map(|l| (0xDC00..0xE000).contains(&l)).unwrap_or(false))
                    } else {
                        (0xDC00..0xE000).contains(&u)
                    };
                    if lone {
                        out.push_str(&raw[last..i]);
                        out.push_str("\\ufffd");
                        i += 6;
                        last = i;
                        continue;
                    }
                    if (0xD800..0xDC00).contains(&u) {
                        i += 12;
                        continue;
                    }
                }
                i += 6;
                continue;
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    out.push_str(&raw[last..]);
    out
}

/// `<what>` of §2c's sentence: the argument's name in backticks where it is known.
pub fn what(path: &[Seg]) -> String {
    let keys: Vec<&str> = path.iter().filter_map(|s| if let Seg::Key(k) = s { Some(k.as_str()) } else { None }).collect();
    if let Some(i) = keys.iter().position(|k| *k == "clientInfo" || *k == "io.modelcontextprotocol/clientInfo") {
        if let Some(f) = keys.get(i + 1) {
            return format!("`clientInfo.{f}`");
        }
        return "`clientInfo`".into();
    }
    if keys.first() == Some(&"params") && keys.get(1) == Some(&"arguments") {
        if let Some(a) = keys.get(2) {
            return format!("`{a}`");
        }
    }
    "this text".into()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finds_lone_surrogates() {
        let r = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_elements","arguments":{"query":"a\ud800b"}}}"#;
        let p = find(r).unwrap();
        assert_eq!(what(&p), "`query`");
        let r = r#"{"id":1,"method":"initialize","params":{"clientInfo":{"name":"x\udc00","version":"1"}}}"#;
        assert_eq!(what(&find(r).unwrap()), "`clientInfo.name`");
        // escapes built from parts, so no editor folds them into characters
        let bs = "\\";
        let ok = format!(r#"{{"a":"{bs}ud83d{bs}ude00","b":["{bs}u00e9"]}}"#);
        assert!(find(&ok).is_none(), "a pair and a plain escape are whole characters");
        let m = mend(&format!(r#"{{"q":"a{bs}ud800b"}}"#));
        let v: serde_json::Value = serde_json::from_str(&m).unwrap();
        assert_eq!(v["q"].as_str().unwrap(), "a\u{fffd}b");
    }
}
