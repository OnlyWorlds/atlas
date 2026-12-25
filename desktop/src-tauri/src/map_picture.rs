//! A Map's picture out of the open folder's own `media/`, for the mapper alone (`tool_picture`). The page
//! names the Map and never a file. Atlas keeps such a picture as `media/<folder>/<folder>/<file>`, with
//! `<image_media_id>.meta.json` beside it that names the file: two strings out of a folder that may be a
//! stranger's, so each is held to be one plain name before the disk is asked. The picture's kind and size are
//! read from its first bytes, and nothing here decodes it.

use crate::folder_world::{inside, list, part, read, settled, settled_up_to, strings_of, Place, Read, World};
use crate::fsops::frame;
use crate::names::valid_child_name;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

/// A larger file is refused, by the size the open file says and by the bytes that come.
const MOST: u64 = 40 << 20;
/// What names it is a few hundred bytes.
const MOST_SIDECAR: u64 = 64 << 10;
/// A picture of more pixels is refused before anything decodes it: a small file can claim any size.
const MOST_PIXELS: u64 = 100_000_000;

/// No such Map, a Map with no picture in the folder, or another world.
const NONE: &str = "none";
/// The Map names a picture whose file is not there, or cannot be read now: another program holds it.
const GONE: &str = "gone";
/// There, and not to be shown: another kind, too large, a name that is a path, a link that leads out.
const REFUSED: &str = "refused";

/// The 22 element types, each the name of its folder under `elements/`.
const TYPES: [&str; 22] = [
    "ability", "character", "collective", "construct", "creature", "event", "family", "institution", "language", "law", "location", "map", "marker", "narrative", "object", "phenomenon", "pin", "relation", "species", "title", "trait", "zone",
];

/// `tool_picture`'s answer, framed as `tool_world`'s: a header of JSON, then the picture's bytes when it is `ok`.
pub fn picture(place: &Place, world: &str, id: &str) -> Vec<u8> {
    let (head, bytes) = match found(place, world, id) {
        Ok((kind, w, h, bytes)) => (json!({ "state": "ok", "type": kind, "w": w, "h": h }), bytes),
        Err(state) => (json!({ "state": state }), vec![]),
    };
    frame(&serde_json::to_vec(&head).unwrap(), &bytes)
}

fn found(place: &Place, world: &str, id: &str) -> Result<(&'static str, u32, u32, Vec<u8>), &'static str> {
    let Place::At(w) = place else { return Err(NONE) };
    // the world the page was given, and never another that is open by now: a copy of a folder holds the same ids
    if w.world != world {
        return Err(NONE);
    }
    let media = map_of(w, id).filter(|m| !m.is_empty()).ok_or(NONE)?;
    let bytes = media_file(w, &media)?;
    let (kind, width, height) = kind_and_size(&bytes).filter(|&(_, w, h)| w > 0 && h > 0 && u64::from(w) * u64::from(h) <= MOST_PIXELS).ok_or(REFUSED)?;
    Ok((kind, width, height, bytes))
}

/// The Map an id names, found as the SDK's folder reader finds it (`@onlyworlds/sdk/folder`): the files directly
/// in a type's folder, `elements/` before `spatial/` and each in the code point order of its path; the first
/// that holds the id, written the same, is the element, and no later one; and what it is, its body says when
/// that is one of the 22 types, else its folder. Answers the Map's `image_media_id`, empty when it has none.
fn map_of(w: &World, id: &str) -> Option<String> {
    if id.is_empty() {
        return None;
    }
    // a file that is empty or held for a moment is waited for once, not each of many that stay so
    let mut waited = false;
    // `list` answers by path in this very order: `elements/` sorts before `spatial/`, and UTF-8 as code points do
    for f in list(w)?.files {
        let Some(folder) = type_folder(&f.path) else { continue };
        let had = match read(&f.disk) {
            Read::Bytes(b) if !b.is_empty() => Read::Bytes(b),
            _ if !waited => {
                waited = true;
                settled(&f.disk)
            }
            other => other,
        };
        let Read::Bytes(bytes) = had else { continue };
        let Some([own, said, media]) = strings_of(&bytes, ["id", "type", "image_media_id"]) else { continue };
        if own.as_deref() != Some(id) {
            continue;
        }
        let said = said.as_deref().filter(|t| TYPES.contains(t));
        return if said.unwrap_or(folder) == "map" { Some(media.unwrap_or_default()) } else { None };
    }
    None
}

/// The type whose folder a listed file lies directly in. `spatial/` is listed for its own four alone.
fn type_folder(path: &str) -> Option<&str> {
    let parts: Vec<&str> = path.split('/').collect();
    match parts[..] {
        [_, of, _] if TYPES.contains(&of) => Some(of),
        _ => None,
    }
}

/// One name of a file, and no road to another place: no separator, no `..`, no drive, no network path, no device,
/// and no dot file.
fn plain(name: &str) -> bool {
    valid_child_name(name) && !name.starts_with('.')
}

/// The bytes of the file a media id names, by the sidecar beside it.
fn media_file(w: &World, id: &str) -> Result<Vec<u8>, &'static str> {
    let sidecar = format!("{id}.meta.json");
    if !plain(id) || !plain(&sidecar) {
        return Err(REFUSED);
    }
    let folder = crate::links::road(&w.folder, &w.folder).map_err(|_| GONE)?;
    fs::symlink_metadata(folder.join("media")).map_err(|_| GONE)?;
    let media = part(&folder, "media").map_err(|_| REFUSED)?;
    let mut leads_out = false;
    for element in folders(w, &media, &media, &mut leads_out) {
        for of in folders(w, &media, &element, &mut leads_out) {
            let said = match file_in(w, &media, of.join(&sidecar)) {
                Ok(p) => p,
                Err(GONE) => continue,
                Err(state) => return Err(state),
            };
            let said = whole(&said, MOST_SIDECAR)?;
            let [name] = strings_of(&said, ["filename"]).ok_or(GONE)?;
            let name = name.ok_or(GONE)?;
            if !plain(&name) {
                return Err(REFUSED);
            }
            return whole(&file_in(w, &media, of.join(name))?, MOST);
        }
    }
    Err(if leads_out { REFUSED } else { GONE })
}

/// A file's bytes, read once more after a moment when it is empty or held; one that stays held cannot be reached now.
fn whole(p: &Path, most: u64) -> Result<Vec<u8>, &'static str> {
    match settled_up_to(p, most) {
        Read::Bytes(b) => Ok(b),
        Read::Left | Read::Held => Err(GONE),
        Read::TooLarge => Err(REFUSED),
    }
}

/// The folders directly in `dir`, by name; `leads_out` when one is a link out of `media/`, which is not followed.
fn folders(w: &World, media: &Path, dir: &Path, leads_out: &mut bool) -> Vec<PathBuf> {
    let mut all: Vec<fs::DirEntry> = fs::read_dir(dir).into_iter().flatten().flatten().filter(|d| !d.file_name().to_string_lossy().starts_with('.')).collect();
    all.sort_by_key(|d| d.file_name());
    let mut out = vec![];
    for d in all {
        let Ok(m) = d.metadata() else { continue };
        match inside(w, media, d.path(), m) {
            Ok((p, m)) if m.is_dir() => out.push(p),
            Ok(_) => {}
            Err(_) => *leads_out = true,
        }
    }
    out
}

/// Where a file in `media/` is on disk; a link is followed to a file of `media/` alone.
fn file_in(w: &World, media: &Path, p: PathBuf) -> Result<PathBuf, &'static str> {
    let m = fs::symlink_metadata(&p).map_err(|_| GONE)?;
    match inside(w, media, p, m) {
        Ok((p, m)) if m.is_file() => Ok(p),
        _ => Err(REFUSED),
    }
}

// ---- a picture's kind and size, from its head ----

fn at<const N: usize>(b: &[u8], i: usize) -> Option<[u8; N]> {
    b.get(i..i.checked_add(N)?)?.try_into().ok()
}
fn be16(b: &[u8], i: usize) -> Option<u32> {
    at(b, i).map(|x| u32::from(u16::from_be_bytes(x)))
}
fn le16(b: &[u8], i: usize) -> Option<u32> {
    at(b, i).map(|x| u32::from(u16::from_le_bytes(x)))
}

/// A PNG, JPEG, WebP or GIF by its first bytes, with the width and height a browser shows it at. None for any
/// other kind, and for a head that is cut short.
fn kind_and_size(b: &[u8]) -> Option<(&'static str, u32, u32)> {
    let (kind, (w, h)) = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        ("image/png", png(b)?)
    } else if b.starts_with(b"\xff\xd8\xff") {
        ("image/jpeg", jpeg(b)?)
    } else if b.starts_with(b"RIFF") && at(b, 8) == Some(*b"WEBP") {
        ("image/webp", webp(b)?)
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        ("image/gif", gif(b)?)
    } else {
        return None;
    };
    Some((kind, w, h))
}

/// The first part, and an `eXIf` part before the picture's own data: its sides change about as a photograph's do.
fn png(b: &[u8]) -> Option<(u32, u32)> {
    if at(b, 8) != Some(*b"\0\0\0\x0dIHDR") {
        return None;
    }
    let (w, h) = (u32::from_be_bytes(at(b, 16)?), u32::from_be_bytes(at(b, 20)?));
    let mut i = 8usize;
    while let (Some(len), Some(kind)) = (at(b, i).map(u32::from_be_bytes), at::<4>(b, i + 4)) {
        let end = (i + 8).checked_add(len as usize)?;
        match &kind {
            b"eXIf" => {
                let on_its_side = b.get(i + 8..end).and_then(tiff_on_its_side) == Some(true);
                return Some(if on_its_side { (h, w) } else { (w, h) });
            }
            b"IDAT" => break,
            // its checksum, then the next part
            _ => i = end.checked_add(4)?,
        }
    }
    Some((w, h))
}

/// The frame's own header, found from part to part as a decoder walks them. A photograph that says it was taken
/// on its side (Exif, orientation 5 to 8) is shown turned, so its two sides are changed about.
fn jpeg(b: &[u8]) -> Option<(u32, u32)> {
    let mut i = 2usize;
    let mut on_its_side = None;
    loop {
        // the next marker: one or more 0xFF, then a byte that is neither that nor zero
        let marker = loop {
            while *b.get(i)? != 0xff {
                i += 1;
            }
            while *b.get(i)? == 0xff {
                i += 1;
            }
            i += 1;
            if b[i - 1] != 0 {
                break b[i - 1];
            }
        };
        match marker {
            // these stand alone
            0x01 | 0xd0..=0xd8 => continue,
            // the picture itself, or its end, with no frame before it
            0xd9 | 0xda => return None,
            _ => {}
        }
        let len = be16(b, i)? as usize;
        let of = b.get(i + 2..i + len)?;
        match marker {
            0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                let (h, w) = (be16(of, 1)?, be16(of, 3)?);
                return Some(if on_its_side == Some(true) { (h, w) } else { (w, h) });
            }
            0xe1 if on_its_side.is_none() => on_its_side = exif_on_its_side(of),
            _ => {}
        }
        i += len;
    }
}

/// Whether an Exif part says the picture is shown turned by a quarter; none when it is no Exif part, or says nothing.
fn exif_on_its_side(of: &[u8]) -> Option<bool> {
    tiff_on_its_side(of.strip_prefix(b"Exif\0")?.get(1..)?)
}

/// The same of what an Exif part holds. The orientation is one unsigned short (kind 3), or it is none.
fn tiff_on_its_side(t: &[u8]) -> Option<bool> {
    let big = match at(t, 0)? {
        [b'M', b'M'] => true,
        [b'I', b'I'] => false,
        _ => return None,
    };
    let two = |i| if big { be16(t, i) } else { le16(t, i) };
    let four = |i| at(t, i).map(|x| if big { u32::from_be_bytes(x) } else { u32::from_le_bytes(x) });
    let first = four(4)? as usize;
    let entries = first.checked_add(2)?;
    (0..two(first)? as usize).map(|n| entries.saturating_add(n * 12)).find(|&e| two(e) == Some(0x0112)).filter(|&e| two(e + 2) == Some(3) && four(e + 4) == Some(1)).and_then(|e| two(e + 8)).map(|o| (5..=8).contains(&o))
}

/// The logical screen, or the first frame where that is larger: a browser makes the room for it.
fn gif(b: &[u8]) -> Option<(u32, u32)> {
    let (w, h, flags) = (le16(b, 6)?, le16(b, 8)?, *b.get(10)?);
    let mut i = 13usize;
    if flags & 0x80 != 0 {
        i += 3usize << ((flags & 7) + 1);
    }
    loop {
        match *b.get(i)? {
            // an extension: its label, then blocks, each with its length before it, up to an empty one
            0x21 => {
                i += 2;
                loop {
                    let n = usize::from(*b.get(i)?);
                    i += n + 1;
                    if n == 0 {
                        break;
                    }
                }
            }
            0x2c => return Some((w.max(le16(b, i + 1)? + le16(b, i + 5)?), h.max(le16(b, i + 3)? + le16(b, i + 7)?))),
            _ => return None,
        }
    }
}

fn webp(b: &[u8]) -> Option<(u32, u32)> {
    let three = |i: usize| at::<3>(b, i).map(|[x, y, z]| u32::from_le_bytes([x, y, z, 0]));
    match &at::<4>(b, 12)? {
        b"VP8X" => Some((three(24)? + 1, three(27)? + 1)),
        b"VP8L" if *b.get(20)? == 0x2f => {
            let bits = u32::from_le_bytes(at(b, 21)?);
            Some(((bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1))
        }
        b"VP8 " if at(b, 23) == Some([0x9d, 0x01, 0x2a]) => Some((le16(b, 26)? & 0x3fff, le16(b, 28)? & 0x3fff)),
        _ => None,
    }
}

#[cfg(test)]
#[path = "map_picture_tests.rs"]
mod tests;
