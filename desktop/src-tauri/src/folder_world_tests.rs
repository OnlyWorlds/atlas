use super::*;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::{Cell, RefCell};

/// What this thread holds of the heap, and the most it held since `most_held` began: whether a file is built, or
/// only read, shows in nothing else.
struct Counted;
thread_local! {
    static HELD: Cell<(isize, isize)> = const { Cell::new((0, 0)) };
    static ASKED: RefCell<Vec<PathBuf>> = const { RefCell::new(vec![]) };
    static LOOKS: Cell<usize> = const { Cell::new(0) };
    static WHEN_WAITED: RefCell<Option<Box<dyn FnOnce()>>> = const { RefCell::new(None) };
}
fn counted(by: isize) {
    let _ = HELD.try_with(|h| {
        let (now, most) = h.get();
        h.set((now + by, most.max(now + by)));
    });
}
unsafe impl GlobalAlloc for Counted {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        counted(l.size() as isize);
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        counted(-(l.size() as isize));
        System.dealloc(p, l)
    }
}
#[global_allocator]
static HEAP: Counted = Counted;
/// The most bytes this thread held at once while `f` ran, over what it held before.
pub(crate) fn most_held<T>(f: impl FnOnce() -> T) -> (T, usize) {
    let from = HELD.with(|h| {
        let (now, _) = h.get();
        h.set((now, now));
        now
    });
    let out = f();
    (out, (HELD.with(|h| h.get().1) - from) as usize)
}
/// A JSON list of lists in lists, `n` times a hundred deep: small as a text, 64 times larger once it is built.
pub(crate) fn lists(n: usize) -> String {
    let one = format!("{}{}", "[".repeat(100), "]".repeat(100));
    format!("[{}]", vec![one; n].join(","))
}

/// The paths Windows was asked about, where each leads, while `f` ran.
pub(crate) fn asked_while<T>(f: impl FnOnce() -> T) -> (T, Vec<PathBuf>) {
    ASKED.with(|a| a.borrow_mut().clear());
    let out = f();
    (out, ASKED.with(|a| a.take()))
}
pub(crate) fn asked(p: &Path) {
    ASKED.with(|a| a.borrow_mut().push(p.to_path_buf()));
}

/// How often a place was looked at for a link while `f` ran.
fn looks_while<T>(f: impl FnOnce() -> T) -> (T, usize) {
    LOOKS.with(|l| l.set(0));
    let out = f();
    (out, LOOKS.with(|l| l.get()))
}
pub(crate) fn looked() {
    LOOKS.with(|l| l.set(l.get() + 1));
}

/// Done at the next wait before a file is read once more, in the place of another program's doing.
pub(crate) fn when_waited(f: impl FnOnce() + 'static) {
    WHEN_WAITED.with(|w| *w.borrow_mut() = Some(Box::new(f)));
}
pub(crate) fn waited() {
    let f = WHEN_WAITED.with(|w| w.borrow_mut().take());
    if let Some(f) = f {
        f();
    }
}

pub(crate) struct Folder(pub PathBuf);
impl Folder {
    pub(crate) fn new(name: &str) -> Folder {
        let d = std::env::temp_dir().join(format!("ow-folder-world-{name}-{}", crate::grants::random_hex(4)));
        fs::create_dir_all(&d).unwrap();
        Folder(fs::canonicalize(d).unwrap())
    }
    pub(crate) fn at(&self, path: &str) -> PathBuf {
        path.split('/').fold(self.0.clone(), |p, n| p.join(n))
    }
    pub(crate) fn put(&self, path: &str, text: impl AsRef<[u8]>) -> &Folder {
        let p = self.at(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
        self
    }
    pub(crate) fn place(&self) -> Place {
        self.place_of(self.0.clone())
    }
    fn place_of(&self, folder: PathBuf) -> Place {
        Place::At(World { world: "w-1".into(), name: "Saltmere".into(), folder, guard: Guard::default() })
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

type Files = Vec<(String, Option<Vec<u8>>)>;

/// The answer unpacked as the page unpacks it: its header, and each file's bytes by path.
fn open(answer: &[u8]) -> (Value, Files) {
    let n = u32::from_le_bytes(answer[..4].try_into().unwrap()) as usize;
    let head: Value = serde_json::from_slice(&answer[4..4 + n]).unwrap();
    let body = &answer[4 + n..];
    let bytes = |f: &Value| {
        let (at, len) = (f["offset"].as_u64()? as usize, f["len"].as_u64()? as usize);
        Some(body[at..at + len].to_vec())
    };
    let files = head["files"].as_array().map(|l| l.iter().map(|f| (f["path"].as_str().unwrap().to_string(), bytes(f))).collect()).unwrap_or_default();
    (head, files)
}
fn state(place: &Place) -> Value {
    open(&answer(place)).0
}
fn paths(place: &Place) -> Vec<String> {
    let mut p: Vec<String> = open(&answer(place)).1.into_iter().map(|f| f.0).collect();
    p.sort();
    p
}
pub(crate) fn holds(bytes: &[u8], text: &str) -> bool {
    bytes.windows(text.len()).any(|w| w == text.as_bytes())
}

/// A folder link that needs no right of its own: a junction on Windows, a symbolic link elsewhere.
pub(crate) fn link_folder(at: &Path, to: &Path) {
    let plain = |p: &Path| p.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J", &plain(at), &plain(to)]).output().unwrap().status.success());
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(plain(to), at).unwrap();
}

/// A link to a folder of another computer, or to a file there: this computer by its number, and no such folder on it.
#[cfg(windows)]
pub(crate) const FAR: &str = r"\\127.0.0.1\ow-no-such-folder\x";
/// The same folder in the system's own words, with no computer named in them.
#[cfg(windows)]
const FAR_BY_THE_SYSTEMS_WORDS: &str = r"\Device\Mup\127.0.0.1\ow-no-such-folder\x";
/// A real symbolic link; false where the account may not make one, which on a runner is a fault.
#[cfg(windows)]
pub(crate) fn symlinked(at: &Path, to: &Path, folder: bool) -> bool {
    use std::os::windows::fs::{symlink_dir, symlink_file};
    fs::create_dir_all(at.parent().unwrap()).unwrap();
    let made = if folder { symlink_dir(to, at) } else { symlink_file(to, at) };
    if let Err(e) = &made {
        assert!(std::env::var("CI").is_err(), "the link could not be made on a runner: {e}");
        eprintln!("not run here: a symbolic link needs a right this account has not ({e})");
    }
    made.is_ok()
}

const ELEMENT: &str = r#"{"id":"e1","name":"Ostrand Vale"}"#;

#[test]
fn the_answer_is_world_json_and_the_elements_and_no_key_or_private_file() {
    let d = Folder::new("whole");
    d.put("world.json", r#"{"id":"w","name":"FIND-ME-WORLD","api":{"key":"SECRET-KEY","pin":"SECRET-PIN"},"unit":{"api":"kept, not the block"}}"#);
    d.put("elements/location/ostrand-vale--e1.json", ELEMENT).put("elements/deep/er/still.json", r#"{"id":"e2"}"#);
    d.put("elements/location/.hidden.json", "SECRET-DOT-FILE").put("elements/.trash/x.json", "SECRET-DOT-FOLDER");
    d.put("elements/location/notes.txt", "SECRET-TXT").put("elements/location/.a.json.owstage-0123456789abcdef", "SECRET-STAGED");
    d.put(".env", "SECRET-ENV").put(".atlas/index.json", "SECRET-ATLAS").put("records/r.json", "SECRET-RECORD");
    d.put("media/m.json", "SECRET-MEDIA").put("other.json", "SECRET-OTHER");
    // of `spatial/`, its four folders and the files directly in them
    for (of, name) in [("map", "The Isles"), ("pin", "A Pin"), ("zone", "A Zone"), ("marker", "A Marker")] {
        d.put(&format!("spatial/{of}/s.json"), format!(r#"{{"name":"{name}"}}"#));
    }
    d.put("spatial/other/s.json", "SECRET-SPATIAL").put("spatial/s.json", "SECRET-SPATIAL").put("spatial/map/deep/s.json", "SECRET-SPATIAL").put("spatial/.map/s.json", "SECRET-SPATIAL").put("spatial/map/.s.json", "SECRET-SPATIAL").put("spatial/map/s.txt", "SECRET-SPATIAL");
    let a = answer(&d.place());
    let (head, files) = open(&a);
    assert_eq!((head["state"].as_str(), head["world"].as_str(), head["name"].as_str()), (Some("open"), Some("w-1"), Some("Saltmere")));
    assert_eq!(paths(&d.place()), ["elements/deep/er/still.json", "elements/location/ostrand-vale--e1.json", "spatial/map/s.json", "spatial/marker/s.json", "spatial/pin/s.json", "spatial/zone/s.json", "world.json"]);
    // searched as bytes, with strings that must be found
    assert!(holds(&a, "FIND-ME-WORLD") && holds(&a, "Ostrand Vale") && holds(&a, "kept, not the block") && holds(&a, "The Isles") && holds(&a, "A Marker"));
    assert!(!holds(&a, "SECRET"), "{}", String::from_utf8_lossy(&a));
    // nor the folder's own path, nor a token
    assert!(!holds(&a, "ow-folder-world") && !holds(&a, "ow1.") && !holds(&a, "owv1."));
    assert_eq!(files.iter().find(|f| f.0.contains("ostrand")).unwrap().1.as_deref(), Some(ELEMENT.as_bytes()));
}

#[test]
fn a_byte_order_mark_is_taken_off_and_depth_is_bounded() {
    let d = Folder::new("bom");
    d.put("world.json", "\u{feff}{\"id\":\"w\",\"api\":{\"key\":\"SECRET\"}}");
    let (head, files) = open(&answer(&d.place()));
    assert_eq!(head["state"], "open");
    assert_eq!(files[0].1.as_deref(), Some(br#"{"id":"w"}"#.as_slice()));
    let nested = |n: usize| format!("{{\"a\":{}{}}}", "[".repeat(n), "]".repeat(n));
    d.put("world.json", &nested(120));
    assert_eq!(state(&d.place())["state"], "open");
    d.put("world.json", &nested(200));
    assert_eq!(state(&d.place()), json!({"state": "unreadable"}));
    assert_eq!(stamp_of(&d.place()), json!({"state": "unreadable"}));
}

#[test]
fn a_world_json_is_handed_on_without_its_api_block_however_it_is_written() {
    let d = Folder::new("api");
    let of = |text: &str| {
        d.put("world.json", text);
        let (head, files) = open(&answer(&d.place()));
        (head["state"].as_str().unwrap().to_string(), files.first().map(|f| String::from_utf8(f.1.clone().unwrap()).unwrap()))
    };
    for (text, want) in [
        (r#"{"id":"w","\u0061pi":{"key":"SECRET"},"api":{"key":"SECRET"},"name":"x"}"#, r#"{"id":"w","name":"x"}"#),
        (r#" { "api" : {"key":"SECRET"} , "a" : [ 1, {"api":"kept"} ] } "#, r#"{"a":[ 1, {"api":"kept"} ]}"#),
        (r#"{"api":1}"#, "{}"),
        // half an emoji, as `JSON.stringify` writes a text cut in two
        (r#"{"id":"w","name":"Isles \ud83c"}"#, r#"{"id":"w","name":"Isles \ud83c"}"#),
    ] {
        assert_eq!(of(text), ("open".into(), Some(want.into())), "{text}");
    }
    for text in [r#"{"id":"w"} x"#, r#"{"id":"w",}"#, r#"{"id" "w"}"#, r#"{"a":[}"#] {
        assert_eq!(of(text), ("unreadable".into(), None), "{text}");
    }
}

#[test]
fn a_world_json_is_never_built_however_it_is_nested() {
    let d = Folder::new("built-world");
    let text = format!(r#"{{"id":"w","pad":{},"api":{{"key":"SECRET"}}}}"#, lists(10_000));
    d.put("world.json", &text);
    let (a, most) = most_held(|| answer(&d.place()));
    assert!(holds(&a, r#""open""#) && !holds(&a, "SECRET"));
    assert!(most < 8 * text.len(), "{most} bytes held for a text of {}", text.len());
}

#[test]
fn the_states() {
    for (place, want) in [(Place::None, "none"), (Place::Gone, "gone")] {
        assert_eq!(state(&place), json!({ "state": want }));
        assert_eq!(stamp_of(&place), json!({ "state": want }));
    }
    let d = Folder::new("states");
    d.put("elements/a/b.json", ELEMENT);
    // a folder that is not there; a folder with no world.json
    for place in [d.place_of(d.at("moved")), d.place()] {
        assert_eq!(state(&place), json!({"state": "gone"}));
        assert_eq!(stamp_of(&place), json!({"state": "gone"}));
    }
    // no JSON; JSON that is no object; an empty file. None of its bytes are handed over
    for text in [r#"{ "api": {"key": "SECRET""#, r#"["SECRET"]"#, ""] {
        d.put("world.json", text);
        assert_eq!(state(&d.place()), json!({"state": "unreadable"}), "{text}");
        assert!(!holds(&answer(&d.place()), "SECRET"));
        assert_eq!(stamp_of(&d.place()), json!({"state": "unreadable"}));
    }
    // a world with no elements folder is open
    let e = Folder::new("bare");
    e.put("world.json", "{}");
    assert_eq!(paths(&e.place()), ["world.json"]);
}

#[test]
fn a_link_leads_only_to_what_the_answer_could_hold() {
    let out = Folder::new("outside");
    out.put("secret.json", "SECRET-OUTSIDE").put("elements/x.json", "SECRET-OUTSIDE");
    let d = Folder::new("links");
    d.put("world.json", "{}").put("elements/location/a.json", ELEMENT).put("records/r.json", "SECRET-RECORD").put("elements/.kept/k.json", "SECRET-DOT");
    link_folder(&d.at("elements/away"), &out.0);
    link_folder(&d.at("elements/records"), &d.at("records"));
    link_folder(&d.at("elements/kept"), &d.at("elements/.kept"));
    // back up the tree: read once, never for ever
    link_folder(&d.at("elements/loop"), &d.at("elements"));
    assert_eq!(paths(&d.place()), ["elements/location/a.json", "world.json"]);
    assert!(!holds(&answer(&d.place()), "SECRET"));
    // the control: a link that stays inside elements/ is followed, and its folder is read once
    d.put("elements/store/s.json", ELEMENT);
    link_folder(&d.at("elements/alias"), &d.at("elements/store"));
    let p = paths(&d.place());
    assert_eq!(p.iter().filter(|x| x.ends_with("/s.json")).count(), 1, "{p:?}");
    // elements itself a link: inside the folder it is followed, out of it the world is open with none
    let e = Folder::new("links-root");
    e.put("world.json", "{}").put("kept/in.json", ELEMENT);
    link_folder(&e.at("elements"), &e.at("kept"));
    assert_eq!(paths(&e.place()), ["elements/in.json", "world.json"]);
    let f = Folder::new("links-out");
    f.put("world.json", "{}");
    link_folder(&f.at("elements"), &out.at("elements"));
    assert_eq!(paths(&f.place()), ["world.json"]);
}

#[test]
fn elements_never_leads_to_a_folder_that_is_kept_back() {
    for (name, kept) in [("kept-records", "records"), ("kept-media", "Media"), ("kept-deeper", "spatial/map")] {
        let d = Folder::new(name);
        d.put("world.json", "{}").put(&format!("{kept}/r.json"), "SECRET-KEPT");
        link_folder(&d.at("elements"), &d.at(kept));
        // nothing by the name `elements`; what lies in `spatial/` is handed on as its own, once
        let own: &[&str] = if kept == "spatial/map" { &["spatial/map/r.json", "world.json"] } else { &["world.json"] };
        assert_eq!(paths(&d.place()), own, "{kept}");
        assert_eq!(holds(&answer(&d.place()), "SECRET"), own.len() == 2, "{kept}");
    }
}

/// `spatial` is linked by the rule for `elements`: to a place inside the folder, and never into another of the
/// world's own folders, `elements` with them, whose files would then come twice.
#[test]
fn a_linked_spatial_follows_the_rule_for_elements() {
    let d = Folder::new("spatial-in");
    d.put("world.json", "{}").put("kept/pin/p.json", ELEMENT).put("kept/other/x.json", "SECRET-OTHER");
    link_folder(&d.at("spatial"), &d.at("kept"));
    assert_eq!(paths(&d.place()), ["spatial/pin/p.json", "world.json"]);
    for of in ["records", "Media", "elements"] {
        let d = Folder::new(&format!("spatial-{of}"));
        d.put("world.json", "{}").put(&format!("{of}/map/r.json"), "SECRET-KEPT");
        link_folder(&d.at("spatial"), &d.at(of));
        assert!(!paths(&d.place()).iter().any(|p| p.starts_with("spatial/")), "{of}");
        assert_eq!(holds(&answer(&d.place()), "SECRET"), of == "elements", "{of}");
    }
    let out = Folder::new("spatial-outside");
    out.put("map/s.json", "SECRET-OUTSIDE").put("s.json", "SECRET-OUTSIDE");
    let d = Folder::new("spatial-out");
    d.put("world.json", "{}");
    link_folder(&d.at("spatial"), &out.0);
    assert_eq!(paths(&d.place()), ["world.json"]);
    // and one of its four that leads out, or into another of the world's folders
    let d = Folder::new("spatial-four");
    d.put("world.json", "{}").put("spatial/pin/p.json", ELEMENT).put("records/r.json", "SECRET-RECORD");
    link_folder(&d.at("spatial/map"), &out.at("map"));
    link_folder(&d.at("spatial/zone"), &d.at("records"));
    assert_eq!(paths(&d.place()), ["spatial/pin/p.json", "world.json"]);
}

/// A folder nobody may look into, until this is dropped: Windows' own refusal, for whoever runs the test. `whole`:
/// not even where it leads can be asked; else only its listing is refused.
struct Shut(PathBuf);
impl Shut {
    fn new(at: PathBuf, whole: bool) -> Shut {
        #[cfg(windows)]
        Shut::icacls(&at, &["/deny", if whole { "*S-1-1-0:(F)" } else { "*S-1-1-0:(RD)" }]);
        #[cfg(not(windows))]
        {
            let _ = whole;
            fs::set_permissions(&at, std::os::unix::fs::PermissionsExt::from_mode(0)).unwrap();
        }
        let shut = Shut(at);
        let e = fs::read_dir(&shut.0).expect_err("the control: the folder is refused here");
        assert_eq!(e.kind(), std::io::ErrorKind::PermissionDenied);
        shut
    }
    #[cfg(windows)]
    fn icacls(at: &Path, how: &[&str]) {
        let plain = at.to_string_lossy().trim_start_matches(r"\\?\").to_string();
        let out = std::process::Command::new("icacls").arg(plain).args(how).output().unwrap();
        assert!(out.status.success(), "{out:?}");
    }
}
impl Drop for Shut {
    fn drop(&mut self) {
        #[cfg(windows)]
        Shut::icacls(&self.0, &["/remove:d", "*S-1-1-0"]);
        #[cfg(not(windows))]
        let _ = fs::set_permissions(&self.0, std::os::unix::fs::PermissionsExt::from_mode(0o755));
    }
}

/// A folder that is there and cannot be listed is named, and all else comes; once it can be, it is as it was. One
/// that is not there, or that a link of the folder's is refused for, is never named.
#[test]
fn a_folder_that_cannot_be_listed_is_named_and_one_that_is_not_there_is_not() {
    let out = Folder::new("unlisted-out");
    out.put("s.json", "SECRET-OUTSIDE");
    let d = Folder::new("unlisted");
    d.put("world.json", "{}").put("elements/character/a.json", ELEMENT).put("elements/location/deep/er/l.json", ELEMENT).put("spatial/pin/p.json", ELEMENT).put("spatial/other/x.json", "x").put("elements/notes/n.txt", "x");
    link_folder(&d.at("elements/away"), &out.0);
    let unlisted = || state(&d.place()).get("unlisted").cloned();
    let whole = (paths(&d.place()), stamp_of(&d.place()));
    assert_eq!(unlisted(), None, "nothing to name");
    {
        let _shut = [Shut::new(d.at("elements/character"), false), Shut::new(d.at("elements/location/deep"), false), Shut::new(d.at("spatial/pin"), false), Shut::new(d.at("spatial/other"), false)];
        let from = std::time::Instant::now();
        assert_eq!(unlisted(), Some(json!(["elements/character", "elements/location/deep", "spatial/pin"])));
        assert!(from.elapsed() >= AGAIN_AFTER && from.elapsed() < AGAIN_AFTER * 10, "one wait for all of them");
        assert_eq!(paths(&d.place()), ["world.json"]);
        assert_eq!(state(&d.place())["stamp"], stamp_of(&d.place())["stamp"], "the look and the answer agree");
        assert_ne!(stamp_of(&d.place()), whole.1);
    }
    assert_eq!((paths(&d.place()), stamp_of(&d.place()), unlisted()), (whole.0, whole.1, None), "as it was");
    // the layout itself, its listing refused and then even the question where it leads
    for (at, all) in [("elements", false), ("elements", true), ("spatial", true)] {
        let _shut = Shut::new(d.at(at), all && cfg!(windows));
        assert_eq!(unlisted(), Some(json!([at])), "{at}, {all}");
        assert!(paths(&d.place()).iter().all(|p| !p.starts_with(at)) && paths(&d.place()).len() > 1, "the other still comes");
    }
    // a file by a folder's name is no folder
    let e = Folder::new("unlisted-file");
    e.put("world.json", "{}").put("elements", "x");
    assert_eq!(state(&e.place()).get("unlisted"), None);
}

/// It could not be listed; and a minute later it is deleted. The files are the same, none of its, and the answer is not.
#[test]
fn a_folder_deleted_after_it_could_not_be_listed_is_another_answer() {
    let d = Folder::new("unlisted-then-gone");
    d.put("world.json", "{}").put("spatial/map/m.json", ELEMENT).put("spatial/pin/p.json", ELEMENT);
    let (unlisted, files) = {
        let _shut = Shut::new(d.at("spatial/pin"), false);
        (stamp_of(&d.place()), paths(&d.place()))
    };
    fs::remove_file(d.at("spatial/pin/p.json")).unwrap();
    fs::remove_dir(d.at("spatial/pin")).unwrap();
    assert_eq!(paths(&d.place()), files, "the same files");
    assert_ne!(stamp_of(&d.place()), unlisted, "and another stamp, so the tool looks again");
}

/// A listing that breaks off gives what it had, and is asked no further: the disk would refuse for ever.
#[test]
fn a_listing_that_breaks_off_ends_there() {
    let asked = Cell::new(0);
    let broken = std::iter::from_fn(|| {
        asked.set(asked.get() + 1);
        assert!(asked.get() < 100, "asked for ever");
        Some(if asked.get() < 3 { Ok(asked.get()) } else { Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)) })
    });
    assert_eq!(until_refused(broken), (vec![1, 2], true));
    assert_eq!(asked.get(), 3);
    assert_eq!(until_refused([Ok(1), Ok(2)].into_iter()), (vec![1, 2], false));
}

/// Refused at the first look and listed at the second: nothing is named, and its files come.
#[test]
fn a_folder_refused_for_a_moment_is_listed_at_the_second_try() {
    let d = Folder::new("unlisted-moment");
    d.put("world.json", "{}").put("elements/character/a.json", ELEMENT);
    let shut = Shut::new(d.at("elements/character"), false);
    when_waited(move || drop(shut));
    let (head, files) = open(&answer(&d.place()));
    assert_eq!((head.get("unlisted"), files.len()), (None, 2));
}

/// Windows connects to the computer a link names when it is asked where the link leads: so it is not asked.
#[cfg(windows)]
#[test]
fn a_link_to_another_computer_is_refused_and_never_asked_about() {
    for (at, folder) in [("elements/far", true), ("elements/map/far.json", false), ("elements", true), ("spatial", true), ("spatial/pin", true), ("spatial/zone/far.json", false), ("world.json", false)] {
        // the link itself; and one beside the world's own folders that a link of this folder leads to
        for (by_another, far) in [(false, FAR), (true, FAR), (false, FAR_BY_THE_SYSTEMS_WORDS), (true, FAR_BY_THE_SYSTEMS_WORDS)] {
            let d = Folder::new("far");
            if at != "world.json" {
                d.put("world.json", "{}");
            }
            let hop = d.at("beside");
            if by_another && !symlinked(&hop, Path::new(far), folder) || !symlinked(&d.at(at), if by_another { &hop } else { Path::new(far) }, folder) {
                return;
            }
            let (answer, asked) = asked_while(|| state(&d.place()));
            assert_eq!(answer["state"], if at == "world.json" { "gone" } else { "open" }, "{at}");
            assert!(!asked.iter().any(|p| *p == d.at(at)), "{at} to {far}, by another: {by_another}: {asked:?}");
            assert!(!answer.to_string().contains("far"), "{at}: {answer}");
        }
    }
    // the control: a link of the same kind that stays inside is asked about, and followed
    let d = Folder::new("near");
    d.put("world.json", "{}").put("elements/store/s.json", ELEMENT).put("elements/map/m.json", ELEMENT);
    assert!(symlinked(&d.at("elements/near"), &d.at("elements/store"), true));
    let (files, asked) = asked_while(|| paths(&d.place()));
    assert!(asked.contains(&d.at("elements/near")), "{asked:?}");
    assert_eq!(files.iter().filter(|p| p.ends_with("/s.json")).count(), 1, "{files:?}");
}

/// Whoever may not look at the link itself can't tell where it leads, and Windows follows it for them all the same:
/// so it is not asked, and what lies there is said to be unread.
#[cfg(windows)]
#[test]
fn a_link_that_refuses_the_look_is_never_asked_about() {
    for far in [FAR, FAR_BY_THE_SYSTEMS_WORDS] {
        let d = Folder::new("far-shut");
        d.put("world.json", "{}").put("elements/map/m.json", ELEMENT);
        let at = d.at("elements/map/far.json");
        if !symlinked(&at, Path::new(far), false) {
            return;
        }
        // `/L`: the link's own list and not that of the place it leads to
        let own = |how: &[&str]| Shut::icacls(&at, &[how, &["/L"]].concat());
        own(&["/deny", "*S-1-1-0:(F)"]);
        let refused = fs::read_link(&at).map_err(|e| e.kind());
        let ((said, files), asked) = asked_while(|| (state(&d.place()), paths(&d.place())));
        own(&["/remove:d", "*S-1-1-0"]);
        assert_eq!(refused, Err(std::io::ErrorKind::PermissionDenied), "the control: the look is refused here");
        assert!(!asked.contains(&at), "{far}: {asked:?}");
        assert_eq!((said["unlisted"].clone(), files), (json!(["elements/map"]), vec!["elements/map/m.json".to_string(), "world.json".to_string()]));
    }
}

/// A link of the folder's to a place this account may not open leads to nothing of this world: it is passed over, and
/// never makes the folder it lies in one that could not be listed, which a tool would keep its old elements for.
#[test]
fn a_link_to_a_place_nobody_may_open_is_passed_over() {
    let out = Folder::new("shut-out");
    out.put("s.json", "SECRET-OUTSIDE");
    let d = Folder::new("shut-link");
    d.put("world.json", "{}").put("elements/character/a.json", ELEMENT);
    link_folder(&d.at("elements/character/out"), &out.0);
    let _shut = Shut::new(out.0.clone(), true);
    assert_eq!(state(&d.place()).get("unlisted"), None);
    assert_eq!(paths(&d.place()), ["elements/character/a.json", "world.json"]);
}

/// A cloud drive marks each of its files as a link is marked, so a listing asks about each. No link is there, which
/// one look tells: the road from the drive's root down to it is not walked for every file.
#[test]
fn an_entry_that_is_no_link_is_looked_at_once() {
    let d = Folder::new("looks");
    d.put("elements/a/deep/er/e.json", ELEMENT);
    let at = d.at("elements/a/deep/er/e.json");
    assert_eq!(looks_while(|| leads_to(&d.0, &at)), (Ok(at.clone()), 1));
    // the control: from a real link the road is walked, part after part, and followed
    link_folder(&d.at("elements/near"), &d.at("elements/a"));
    let (to, looks) = looks_while(|| leads_to(&d.0, &d.at("elements/near")));
    assert!(to == Ok(d.at("elements/a")) && looks > 3, "{to:?} after {looks} looks");
}

#[cfg(windows)]
#[test]
fn another_computer_is_known_by_a_paths_words() {
    let (here, shared) = (Path::new(r"\\?\C:\worlds\salt"), Path::new(r"\\?\UNC\Desk\worlds\salt"));
    for far in [r"\\host\share\x", r"\\?\UNC\host\share\x", "//host/share/x", r"\\host@80\share", r"\\?\GLOBALROOT\Device\Mup\host\share", r"\\.\UNC\host\share"] {
        assert!(on_another_computer(here, Path::new(far)) && on_another_computer(shared, Path::new(far)), "{far}");
    }
    for near in [r"C:\x", r"\\?\C:\x", r"\\?\Volume{0a1b}\x", r"beside\x", r"..\x"] {
        assert!(!on_another_computer(here, Path::new(near)) && !in_the_systems_words(Path::new(near)), "{near}");
    }
    for raw in [r"\Device\Mup\host\share\x", r"\??\UNC\host\share", r"\worlds\x", "/worlds/x"] {
        assert!(in_the_systems_words(Path::new(raw)), "{raw}");
    }
    // a world on a share of its own: that computer is no other
    assert!(!on_another_computer(shared, Path::new(r"\\desk\worlds\x")) && on_another_computer(here, Path::new(r"\\desk\worlds\x")));
}

/// `world.json` as a real link to another file is refused, wherever that file is.
#[test]
fn a_world_json_that_leads_elsewhere_is_no_world() {
    let out = Folder::new("world-out");
    out.put("world.json", r#"{"name":"SECRET-ELSEWHERE"}"#);
    let d = Folder::new("world-link");
    d.put("elements/a/b.json", ELEMENT).put("other.json", r#"{"name":"SECRET-BESIDE"}"#);
    let link = |to: &Path| {
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(to, d.at("world.json"));
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(to, d.at("world.json"));
        made
    };
    for to in [out.at("world.json"), d.at("other.json")] {
        // Windows gives the right to make a file link to an administrator, or in its developer mode
        if let Err(e) = link(&to) {
            assert!(std::env::var("CI").is_err(), "the link could not be made on a runner: {e}");
            eprintln!("not run here: a file link needs a right this account has not ({e})");
            return;
        }
        assert_eq!(state(&d.place()), json!({"state": "gone"}), "{to:?}");
        assert_eq!(stamp_of(&d.place()), json!({"state": "gone"}), "{to:?}");
        assert!(!holds(&answer(&d.place()), "SECRET"));
        fs::remove_file(d.at("world.json")).unwrap();
    }
    // the control: the file itself, in the same folder
    d.put("world.json", "{}");
    assert_eq!(state(&d.place())["state"], "open");
}

/// A cloud drive's mark on a `world.json` that the disk spells in another case leads to the file itself.
#[cfg(windows)]
#[test]
fn a_file_spelled_in_another_case_leads_to_itself() {
    let d = Folder::new("spelled");
    d.put("World.json", "{}").put("other.json", "{}");
    assert!(leads_to_itself(&d.at("world.json")) && leads_to_itself(&d.at("World.json")));
    // the controls: a road that leads to another file, and one that leads nowhere
    link_folder(&d.at("beside"), &d.0);
    assert!(!leads_to_itself(&d.at("beside/other.json")));
    assert!(!leads_to_itself(&d.at("none.json")));
}

#[test]
fn a_file_over_the_bound_is_named_without_bytes_and_none_of_it_is_read() {
    let d = Folder::new("large");
    d.put("world.json", "{}").put("elements/a/small.json", ELEMENT);
    let sized = |path: &str, n: u64| fs::File::create(d.at(path)).unwrap().set_len(n).unwrap();
    sized("elements/a/over.json", MOST + 1);
    sized("elements/a/at.json", MOST);
    let files = open(&answer(&d.place())).1;
    let of = |p: &str| files.iter().find(|f| f.0 == format!("elements/a/{p}.json")).unwrap().1.as_ref().map(|b| b.len() as u64);
    assert_eq!((of("over"), of("at"), of("small")), (None, Some(MOST), Some(ELEMENT.len() as u64)));
    sized("world.json", MOST + 1);
    assert_eq!(state(&d.place()), json!({"state": "unreadable"}));
}

#[test]
fn an_empty_file_is_read_once_more_and_left_out_if_still_empty() {
    let d = Folder::new("empties");
    d.put("world.json", "{}").put("elements/a/filled.json", "").put("elements/a/never.json", "");
    let from = std::time::Instant::now();
    let a = answer_with(&d.place(), |m| {
        if m == Moment::ReadOnce {
            d.put("elements/a/filled.json", ELEMENT);
        }
    });
    assert!(from.elapsed() >= AGAIN_AFTER);
    let files = open(&a).1;
    assert_eq!(files.iter().map(|f| f.0.as_str()).collect::<Vec<_>>(), ["world.json", "elements/a/filled.json"]);
    assert_eq!(files[1].1.as_deref(), Some(ELEMENT.as_bytes()));
}

#[test]
fn the_stamp_is_taken_before_the_first_byte_and_moves_with_every_change() {
    let d = Folder::new("stamp");
    d.put("world.json", "{}").put("elements/a/one.json", ELEMENT);
    let first = stamp_of(&d.place());
    assert_eq!(state(&d.place())["stamp"], first["stamp"]);
    assert_eq!(stamp_of(&d.place()), first, "nothing changed");
    // a save that lands between the listing and the read: the new bytes, under the older stamp
    let (head, files) = open(&answer_with(&d.place(), |m| {
        if m == Moment::Listed {
            d.put("elements/a/one.json", r#"{"id":"e1","name":"longer than it was"}"#);
        }
    }));
    assert_eq!(head["stamp"], first["stamp"]);
    assert!(holds(files.iter().find(|f| f.0.ends_with("one.json")).unwrap().1.as_deref().unwrap(), "longer"));
    let second = stamp_of(&d.place());
    assert_ne!(second["stamp"], first["stamp"], "so the next look finds another");
    // one added; what is left out moves nothing; one gone; world.json changed
    d.put("elements/b/two.json", ELEMENT);
    let third = stamp_of(&d.place());
    assert_ne!(third["stamp"], second["stamp"]);
    d.put(".atlas/index.json", "x").put("records/r.json", "x").put("elements/a/.x.json", "x");
    assert_eq!(stamp_of(&d.place()), third);
    fs::remove_file(d.at("elements/b/two.json")).unwrap();
    let fourth = stamp_of(&d.place());
    assert_ne!(fourth["stamp"], third["stamp"]);
    d.put("world.json", r#"{"name":"renamed"}"#);
    let fifth = stamp_of(&d.place());
    assert_ne!(fifth["stamp"], fourth["stamp"]);
    // a Pin that lies in the older layout, moved
    d.put("spatial/pin/p.json", r#"{"id":"p","x":1}"#);
    let sixth = stamp_of(&d.place());
    assert_ne!(sixth["stamp"], fifth["stamp"]);
    d.put("spatial/pin/p.json", r#"{"id":"p","x":1024}"#);
    assert_ne!(stamp_of(&d.place())["stamp"], sixth["stamp"]);
    assert_eq!((&fourth["world"], &fifth["world"]), (&json!("w-1"), &json!("w-1")), "renamed, the same world");
}

/// A file another program holds is named with no bytes, so the tool can say one could not be read.
#[cfg(windows)]
#[test]
fn a_held_file_is_named_without_bytes() {
    use std::os::windows::fs::OpenOptionsExt;
    let d = Folder::new("held");
    d.put("world.json", "{}").put("elements/a/held.json", ELEMENT);
    let hold = fs::OpenOptions::new().read(true).share_mode(0).open(d.at("elements/a/held.json")).unwrap();
    let held = || open(&answer(&d.place())).1.into_iter().find(|f| f.0 == "elements/a/held.json").unwrap().1;
    assert_eq!(held(), None);
    drop(hold);
    assert_eq!(held().as_deref(), Some(ELEMENT.as_bytes()));
}
