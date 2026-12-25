use super::*;
use crate::folder_world::tests::{holds, lists, most_held, when_waited, Folder};
use crate::links::tests::link_folder;
use serde_json::Value;

// ---- pictures of the tests' own: a head as each format writes it, and no picture after it ----

fn png_of(w: u32, h: u32) -> Vec<u8> {
    [b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".as_slice(), &w.to_be_bytes(), &h.to_be_bytes(), b"\x08\x06\0\0\0"].concat()
}
/// A PNG with these parts after its first: each its kind and its bytes (no checksum, which only a decoder asks for).
fn png_with(w: u32, h: u32, parts: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let mut b = [png_of(w, h), vec![0; 4]].concat();
    for (kind, of) in parts {
        b.extend([(of.len() as u32).to_be_bytes().as_slice(), kind.as_slice(), of, &[0; 4]].concat());
    }
    b
}
/// One part of a JPEG: its marker, its length, its bytes.
fn jpeg_part(marker: u8, of: &[u8]) -> Vec<u8> {
    [[0xff, marker].as_slice(), &((of.len() + 2) as u16).to_be_bytes(), of].concat()
}
fn frame_of(marker: u8, w: u16, h: u16) -> Vec<u8> {
    jpeg_part(marker, &[[8u8].as_slice(), &h.to_be_bytes(), &w.to_be_bytes(), &[3, 1, 0x22, 0]].concat())
}
fn jpeg_of(parts: &[Vec<u8>]) -> Vec<u8> {
    [vec![0xff, 0xd8], parts.concat(), vec![0xff, 0xda, 0, 2]].concat()
}
/// What an Exif part holds: one entry, then the orientation, its value of this kind.
fn tiff(big: bool, kind: u16, orientation: u16) -> Vec<u8> {
    let two = |n: u16| if big { n.to_be_bytes() } else { n.to_le_bytes() };
    let four = |n: u32| if big { n.to_be_bytes() } else { n.to_le_bytes() };
    let entry = |tag: u16, kind: u16, value: u16| [two(tag).as_slice(), &two(kind), &four(1), &two(value), &[0, 0]].concat();
    [if big { b"MM".as_slice() } else { b"II" }, &two(42), &four(8), &two(2), &entry(0x0100, 3, 7), &entry(0x0112, kind, orientation), &four(0)].concat()
}
fn exif(big: bool, orientation: u16) -> Vec<u8> {
    jpeg_part(0xe1, &[b"Exif\0\0".as_slice(), &tiff(big, 3, orientation)].concat())
}
/// A WebP of one part.
fn webp_of(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    [b"RIFF".as_slice(), &(data.len() as u32 + 12).to_le_bytes(), b"WEBP", kind, &(data.len() as u32).to_le_bytes(), data].concat()
}
/// A GIF of this screen, its first frame at this place and of this size, after an extension.
fn gif_of(screen: [u16; 2], frame: [u16; 4], colours: bool) -> Vec<u8> {
    let le = |l: &[u16]| l.iter().flat_map(|n| n.to_le_bytes()).collect::<Vec<u8>>();
    let (flags, table): (u8, &[u8]) = if colours { (0x81, &[0x2c; 12]) } else { (0, &[]) };
    [b"GIF89a".as_slice(), &le(&screen), &[flags, 0, 0], table, b"\x21\xf9\x04\x2c\x2c\x2c\x2c\0", b"\x2c", &le(&frame), &[0]].concat()
}

#[test]
fn a_pictures_kind_and_size_are_read_from_its_head() {
    let jfif = jpeg_part(0xe0, b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
    let cases: Vec<(Vec<u8>, Option<(&str, u32, u32)>)> = vec![
        (png_of(800, 600), Some(("image/png", 800, 600))),
        (png_of(60_000, 60_000), Some(("image/png", 60_000, 60_000))),
        // a PNG that says it lies on its side is shown turned too: said before its data, and as one unsigned short
        (png_with(800, 600, &[(b"gAMA", &[0; 4]), (b"eXIf", &tiff(true, 3, 6)), (b"IDAT", &[0; 9])]), Some(("image/png", 600, 800))),
        (png_with(800, 600, &[(b"eXIf", &tiff(false, 3, 8)), (b"IDAT", &[])]), Some(("image/png", 600, 800))),
        (png_with(800, 600, &[(b"eXIf", &tiff(true, 3, 3)), (b"IDAT", &[])]), Some(("image/png", 800, 600))),
        (png_with(800, 600, &[(b"eXIf", &tiff(true, 4, 6)), (b"IDAT", &[])]), Some(("image/png", 800, 600))),
        (png_with(800, 600, &[(b"IDAT", &[0; 9]), (b"eXIf", &tiff(true, 3, 6))]), Some(("image/png", 800, 600))),
        (png_with(800, 600, &[(b"eXIf", b"MM"), (b"IDAT", &[])]), Some(("image/png", 800, 600))),
        (jpeg_of(&[jfif.clone(), frame_of(0xc0, 640, 480)]), Some(("image/jpeg", 640, 480))),
        // progressive; a table that looks like a frame's marker before it; fill bytes between the parts
        (jpeg_of(&[jpeg_part(0xc4, &[0xff, 0xc0, 0, 9, 9, 9, 9]), vec![0xff, 0xff], frame_of(0xc2, 640, 480)]), Some(("image/jpeg", 640, 480))),
        // a photograph taken on its side is shown turned, and one upside down is not
        (jpeg_of(&[exif(true, 6), frame_of(0xc0, 640, 480)]), Some(("image/jpeg", 480, 640))),
        (jpeg_of(&[jfif.clone(), exif(false, 8), frame_of(0xc0, 640, 480)]), Some(("image/jpeg", 480, 640))),
        (jpeg_of(&[exif(false, 3), frame_of(0xc0, 640, 480)]), Some(("image/jpeg", 640, 480))),
        (jpeg_of(&[jfif]), None),
        (webp_of(b"VP8X", &[0, 0, 0, 0, 0x1f, 0x03, 0, 0x57, 0x02, 0]), Some(("image/webp", 800, 600))),
        (webp_of(b"VP8L", &[[0x2fu8].as_slice(), &(799u32 | 599 << 14 | 1 << 28).to_le_bytes()].concat()), Some(("image/webp", 800, 600))),
        (webp_of(b"VP8 ", &[0x30, 1, 0, 0x9d, 0x01, 0x2a, 0x20, 0x43, 0x58, 0x82]), Some(("image/webp", 800, 600))),
        (webp_of(b"ALPH", &[0; 10]), None),
        (gif_of([300, 200], [0, 0, 300, 200], true), Some(("image/gif", 300, 200))),
        // a first frame past its screen: the room a browser makes is the frame's
        (gif_of([1, 1], [10, 0, 50_000, 60_000], false), Some(("image/gif", 50_010, 60_000))),
        (b"GIF89a\x01\0\x01\0\0\0\0\x3b".to_vec(), None),
        (b"<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>".to_vec(), None),
        (b"BM\0\0\0\0".to_vec(), None),
        (vec![], None),
    ];
    for (bytes, want) in &cases {
        assert_eq!(kind_and_size(bytes), *want, "{:x?}", &bytes[..bytes.len().min(48)]);
        // cut short anywhere, it is never read past its end
        for n in 0..bytes.len() {
            let _ = kind_and_size(&bytes[..n]);
        }
    }
}

// ---- the picture of a Map ----

fn map(id: &str, media: &str) -> String {
    json!({ "id": id, "type": "map", "name": "The Isles", "image_media_id": media }).to_string()
}
fn sidecar(filename: &str) -> String {
    json!({ "id": "m", "filename": filename }).to_string()
}
/// What `tool_picture` answers of the Map `id`, asked with the world the page was given: its header, and its bytes.
fn asked(d: &Folder, id: &str) -> (Value, Vec<u8>) {
    let a = picture(&d.place(), "w-1", id);
    let n = u32::from_le_bytes(a[..4].try_into().unwrap()) as usize;
    (serde_json::from_slice(&a[4..4 + n]).unwrap(), a[4 + n..].to_vec())
}
fn state(d: &Folder, id: &str) -> String {
    let (head, bytes) = asked(d, id);
    let state = head["state"].as_str().unwrap().to_string();
    assert!(state == "ok" || (bytes.is_empty() && head == json!({ "state": state })), "{head}");
    state
}
/// A world with one Map, `a`, and its picture where Atlas keeps one.
fn with_a_map(name: &str) -> Folder {
    let d = Folder::new(name);
    d.put("world.json", "{}").put("elements/map/isles--a.json", map("a", "m"));
    d.put("media/a/default/isles.png", png_of(800, 600)).put("media/a/default/m.meta.json", sidecar("isles.png"));
    d
}

#[test]
fn a_maps_picture_is_answered_by_the_maps_id() {
    let d = with_a_map("picture");
    let (head, bytes) = asked(&d, "a");
    assert_eq!((head, bytes), (json!({ "state": "ok", "type": "image/png", "w": 800, "h": 600 }), png_of(800, 600)));
    // not a Map's id, another world's name for this folder, and no world
    d.put("elements/pin/p.json", r#"{"id":"p","image_media_id":"m"}"#);
    for id in ["", "b", "A", "p", "m", "isles--a", "../map/isles--a", "elements/map/isles--a.json", "C:\\Windows\\win.ini"] {
        assert_eq!(state(&d, id), "none", "{id}");
    }
    for place in [Place::None, Place::Gone] {
        assert!(holds(&picture(&place, "w-1", "a"), r#""none""#));
    }
    assert!(holds(&picture(&d.place(), "w-2", "a"), r#""none""#) && holds(&picture(&d.place(), "w-1", "a"), r#""ok""#));
    // a Map with no picture in the folder
    for media in [json!(null), json!(""), json!(7), json!({"a": 1})] {
        d.put("elements/map/isles--a.json", json!({ "id": "a", "image_media_id": media }).to_string());
        assert_eq!(state(&d, "a"), "none", "{media}");
    }
}

/// The rule of the SDK's folder reader, case by case. The window's own suite asks the SDK the same of a folder.
#[test]
fn a_map_is_found_as_the_sdk_finds_it() {
    let el = |id: &str, kind: Option<&str>, n: u32| match kind {
        Some(t) => json!({ "id": id, "type": t, "image_media_id": n.to_string() }),
        None => json!({ "id": id, "image_media_id": n.to_string() }),
    }
    .to_string();
    let d = Folder::new("rule");
    let one = |files: &[(&str, String)]| {
        let _ = fs::remove_dir_all(d.at("elements"));
        let _ = fs::remove_dir_all(d.at("spatial"));
        d.put("world.json", "{}");
        for (path, text) in files {
            d.put(path, text);
        }
        let Place::At(w) = d.place() else { unreachable!() };
        map_of(&w, "a").map(|m| m.parse::<u64>().unwrap())
    };
    // in both layouts: `elements/` wins, whatever the names
    assert_eq!(one(&[("spatial/map/a.json", el("a", None, 1)), ("elements/map/z.json", el("a", None, 2))]), Some(2));
    assert_eq!(one(&[("spatial/map/a.json", el("a", None, 1))]), Some(1));
    // two files with one id: the first path in code point order (a capital before a small letter, an accent after both)
    assert_eq!(one(&[("elements/map/b.json", el("a", None, 1)), ("elements/map/B.x.json", el("a", None, 2)), ("elements/map/\u{e9}.json", el("a", None, 3))]), Some(2));
    // a Map in another type's folder is a Map, and what says it is something else is none, wherever it lies
    assert_eq!(one(&[("elements/location/x.json", el("a", Some("map"), 1))]), Some(1));
    assert_eq!(one(&[("elements/map/x.json", el("a", Some("location"), 1))]), None);
    assert_eq!(one(&[("elements/map/x.json", el("a", Some("chart"), 1))]), Some(1));
    // the first that holds the id is the element: a Map after it is not
    assert_eq!(one(&[("elements/location/x.json", el("a", None, 1)), ("elements/map/x.json", el("a", None, 2))]), None);
    // no element: no JSON, an id that is none or another, a folder of no type, a file deeper down or beside the folders
    let after = ("elements/map/z.json", el("a", None, 9));
    for passed in [("elements/map/a.json", "{".to_string()), ("elements/map/a.json", r#"["a"]"#.into()), ("elements/map/a.json", el("A", None, 1)), ("elements/map/a.json", r#"{"id":7}"#.into()), ("elements/chart/a.json", el("a", Some("map"), 1)), ("elements/map/a/a.json", el("a", None, 1)), ("elements/a.json", el("a", Some("map"), 1))] {
        assert_eq!(one(&[passed.clone(), after.clone()]), Some(9), "{passed:?}");
    }
    // half an emoji in a text is no fault, in the Map's own file and in one before it
    let half = |id: &str, n: u32| format!(r#"{{"id":"{id}","name":"Isles \ud83c","image_media_id":"{n}"}}"#);
    assert_eq!(one(&[("elements/map/a.json", half("a", 1)), ("elements/map/b.json", el("a", None, 2))]), Some(1));
    assert_eq!(one(&[("elements/location/a.json", half("b", 1)), ("elements/map/b.json", el("a", None, 2))]), Some(2));
    // nested as deep as the SDK reads, and one deeper; of two fields of one name the last holds, as a script reads them
    let deep = |n: usize| format!(r#"{{"id":"a","image_media_id":"1","pad":{}{}}}"#, "[".repeat(n), "]".repeat(n));
    assert_eq!([one(&[("elements/map/a.json", deep(199)), after.clone()]), one(&[("elements/map/a.json", deep(200)), after.clone()])], [Some(1), Some(9)]);
    assert_eq!(one(&[("elements/map/a.json", r#"{"id":"b","type":"pin","image_media_id":"1","id":"a","type":"map","image_media_id":"2"}"#.into())]), Some(2));
    // a byte order mark is no part of the text
    assert_eq!(one(&[("elements/map/a.json", format!("\u{feff}{}", el("a", None, 1)))]), Some(1));
}

/// A file that is small as a text and 64 times larger once it is built, where an element's lies, a sidecar's and the
/// Map's own: read for its few fields, and never built.
#[test]
fn a_file_is_never_built_however_it_is_nested() {
    let d = with_a_map("built");
    let pad = lists(10_000);
    d.put("elements/ability/a.json", format!(r#"{{"id":"x","pad":{pad}}}"#));
    d.put("elements/map/isles--a.json", format!(r#"{{"pad":{pad},"id":"a","image_media_id":"m"}}"#));
    d.put("media/a/default/m.meta.json", format!(r#"{{"pad":{},"filename":"isles.png"}}"#, lists(300)));
    let (said, most) = most_held(|| state(&d, "a"));
    assert_eq!(said, "ok");
    assert!(most < 4 * pad.len(), "{most} bytes held for a text of {}", pad.len());
    // the sidecar by itself, its few KB beside nothing larger
    d.put("elements/ability/a.json", "{}").put("elements/map/isles--a.json", map("a", "m"));
    let (said, most) = most_held(|| state(&d, "a"));
    assert_eq!(said, "ok");
    assert!(most < 1 << 20, "{most} bytes held for a sidecar of 60 KB");
    // and one past its bound is not read
    d.put("media/a/default/m.meta.json", format!(r#"{{"pad":{pad},"filename":"isles.png"}}"#));
    let (said, most) = most_held(|| state(&d, "a"));
    assert_eq!(said, "refused");
    assert!(most < 1 << 20, "{most}");
}

/// Both strings come out of the folder. None of them leads anywhere but to a file beside the sidecar.
#[test]
fn a_name_that_is_a_road_elsewhere_opens_nothing() {
    let out = Folder::new("picture-outside");
    let secret = [png_of(9, 9), b"SECRET-OUTSIDE".to_vec()].concat();
    out.put("secret.png", &secret).put("m.meta.json", sidecar("secret.png"));
    let d = with_a_map("picture-names");
    // beside the world's folder, so a road of `..` leads to it: media/a/default, media/a, media, the folder
    let beside = format!("../../../../{}", out.0.file_name().unwrap().to_string_lossy());
    let whole = out.0.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    d.put("media/a/x.png", &secret).put("world-secret.png", &secret);
    let sep = std::path::MAIN_SEPARATOR;
    let roads = [format!("{beside}/secret.png"), "..".to_string(), ".".into(), "../x.png".into(), "..\\x.png".into(), "../../../world-secret.png".into(), format!("{beside}/secret.png").replace('/', "\\"), format!("{whole}{sep}secret.png"), "C:secret.png".into(), "\\\\127.0.0.1\\share\\x.png".into(), "//127.0.0.1/share/x.png".into(), "\\\\?\\C:\\x.png".into(), "NUL".into(), "isles.png:stream".into(), ".hidden.png".into(), "isles.png ".into(), "a\u{0}b".into()];
    for road in &roads {
        d.put("media/a/default/m.meta.json", sidecar(road));
        let (head, bytes) = asked(&d, "a");
        assert_eq!((head["state"].as_str(), bytes.len()), (Some("refused"), 0), "the sidecar's {road:?}: {head}");
    }
    d.put("media/a/default/m.meta.json", sidecar("isles.png"));
    for road in roads.iter().cloned().chain([format!("{beside}/m"), format!("{whole}{sep}m")]) {
        d.put("elements/map/isles--a.json", map("a", &road));
        let (head, bytes) = asked(&d, "a");
        assert_eq!((head["state"].as_str(), bytes.len()), (Some("refused"), 0), "the Map's {road:?}: {head}");
    }
    // the control: the plain names, in the same folder
    d.put("elements/map/isles--a.json", map("a", "m"));
    assert_eq!(state(&d, "a"), "ok");
}

#[test]
fn a_link_that_leaves_media_is_not_followed() {
    let out = Folder::new("picture-linked");
    let secret = [png_of(9, 9), b"SECRET-OUTSIDE".to_vec()].concat();
    for at in ["default", "a/default"] {
        out.put(&format!("{at}/secret.png"), &secret).put(&format!("{at}/m.meta.json"), sidecar("secret.png"));
    }
    let bare = |name: &str| {
        let d = Folder::new(name);
        d.put("world.json", "{}").put("elements/map/a.json", map("a", "m"));
        d
    };
    let refused = |d: &Folder, what: &str| {
        assert_eq!(state(d, "a"), "refused", "{what}");
    };
    // `media` itself, a Map's folder in it, and the folder under that
    let d = bare("media-out");
    link_folder(&d.at("media"), &out.0);
    refused(&d, "media");
    let d = bare("media-a-out");
    d.put("media/b/default/x", "x");
    link_folder(&d.at("media/a"), &out.0);
    refused(&d, "media/a");
    let d = bare("media-default-out");
    d.put("media/a/other/x", "x");
    link_folder(&d.at("media/a/default"), &out.at("default"));
    refused(&d, "media/a/default");
    // `media` into another of the world's own folders
    let d = bare("media-records");
    d.put("records/a/default/x.png", png_of(9, 9)).put("records/a/default/m.meta.json", sidecar("x.png"));
    link_folder(&d.at("media"), &d.at("records"));
    refused(&d, "media into records");
    // the control: a link that stays inside is followed
    let d = with_a_map("media-in");
    fs::rename(d.at("media/a"), d.at("media/store")).unwrap();
    link_folder(&d.at("media/a"), &d.at("media/store"));
    assert_eq!(state(&d, "a"), "ok");
}

/// Nor is Windows asked where a link to another computer leads (`a_link_to_another_computer_is_refused_and_never_asked_about`).
#[cfg(windows)]
#[test]
fn a_picture_on_another_computer_is_refused_and_never_asked_about() {
    use crate::links::tests::{asked_another, asked_while, symlinked, FAR};
    for (at, folder) in [("media", true), ("media/a", true), ("media/a/default", true), ("media/a/default/m.meta.json", false), ("media/a/default/isles.png", false)] {
        let d = with_a_map("picture-far");
        let p = d.at(at);
        if folder { fs::remove_dir_all(&p).unwrap() } else { fs::remove_file(&p).unwrap() }
        if !symlinked(&p, Path::new(FAR), folder) {
            return;
        }
        let (said, asked) = asked_while(|| state(&d, "a"));
        assert_eq!(said, "refused", "{at}");
        assert!(!asked_another(&asked, &p), "{at}: {asked:?}");
    }
}

/// The file itself a link, where the account may make one (`a_world_json_that_leads_elsewhere_is_no_world`).
#[test]
fn a_picture_that_is_a_link_out_is_refused() {
    let out = Folder::new("picture-file-out");
    out.put("secret.png", png_of(9, 9)).put("m.meta.json", sidecar("isles.png"));
    let d = with_a_map("picture-file-link");
    for (name, to) in [("isles.png", "secret.png"), ("m.meta.json", "m.meta.json")] {
        let at = d.at("media/a/default").join(name);
        let was = fs::read(&at).unwrap();
        fs::remove_file(&at).unwrap();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(out.at(to), &at);
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(out.at(to), &at);
        if let Err(e) = made {
            assert!(std::env::var("CI").is_err(), "the link could not be made on a runner: {e}");
            eprintln!("not run here: a file link needs a right this account has not ({e})");
            return;
        }
        assert_eq!(state(&d, "a"), "refused", "{name}");
        fs::remove_file(&at).unwrap();
        fs::write(&at, was).unwrap();
        assert_eq!(state(&d, "a"), "ok");
    }
}

#[test]
fn a_picture_that_is_not_there_is_gone() {
    let d = with_a_map("picture-gone");
    fs::remove_file(d.at("media/a/default/isles.png")).unwrap();
    assert_eq!(state(&d, "a"), "gone");
    for said in ["{", "[]", r#"{"filename":7}"#, ""] {
        d.put("media/a/default/m.meta.json", said);
        assert_eq!(state(&d, "a"), "gone", "{said}");
    }
    fs::remove_file(d.at("media/a/default/m.meta.json")).unwrap();
    assert_eq!(state(&d, "a"), "gone");
    fs::remove_dir_all(d.at("media")).unwrap();
    assert_eq!(state(&d, "a"), "gone");
}

/// A file that is empty or held for a moment is read once more; one that stays held is not to be reached now.
#[test]
fn a_picture_or_its_sidecar_is_read_once_more() {
    let d = with_a_map("picture-again");
    for (file, whole) in [("media/a/default/isles.png", png_of(800, 600)), ("media/a/default/m.meta.json", sidecar("isles.png").into_bytes())] {
        d.put(file, "");
        let (at, then) = (d.at(file), whole.clone());
        when_waited(move || fs::write(at, then).unwrap());
        assert_eq!(state(&d, "a"), "ok", "{file}, empty for a moment");
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let hold = || fs::OpenOptions::new().read(true).share_mode(0).open(d.at(file)).unwrap();
            let held = hold();
            when_waited(move || drop(held));
            assert_eq!(state(&d, "a"), "ok", "{file}, held for a moment");
            let held = hold();
            assert_eq!(state(&d, "a"), "gone", "{file}, held all the while");
            drop(held);
            assert_eq!(state(&d, "a"), "ok", "{file}, let go");
        }
    }
}

#[test]
fn a_picture_of_another_kind_or_too_large_is_refused() {
    let d = with_a_map("picture-refused");
    let file = "media/a/default/isles.png";
    for (what, bytes) in [("60,000 by 60,000", png_of(60_000, 60_000)), ("just past the pixels", png_of(10_000, 10_001)), ("no width", png_of(0, 600)), ("an SVG named .png", b"<svg xmlns='http://www.w3.org/2000/svg'/>".to_vec()), ("empty", vec![])] {
        d.put(file, &bytes);
        assert_eq!(state(&d, "a"), "refused", "{what}");
    }
    // the control: at the bound
    d.put(file, png_of(10_000, 10_000));
    assert_eq!(state(&d, "a"), "ok");
    // the file's own size: at 40 MB it is answered, one byte more and it is not
    let grown = |n: u64| fs::OpenOptions::new().write(true).open(d.at(file)).unwrap().set_len(n).unwrap();
    grown(MOST);
    assert_eq!(asked(&d, "a").1.len() as u64, MOST);
    grown(MOST + 1);
    assert_eq!(state(&d, "a"), "refused");
}
