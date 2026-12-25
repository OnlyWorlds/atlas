use super::*;
use crate::folder_world::tests::Folder;
use std::cell::{Cell, RefCell};
use std::path::{Component, Prefix};

const ELEMENT: &str = r#"{"id":"e1","name":"Ostrand Vale"}"#;
thread_local! {
    static ASKED: RefCell<Vec<PathBuf>> = const { RefCell::new(vec![]) };
    static LOOKS: Cell<usize> = const { Cell::new(0) };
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
pub(crate) fn looks_while<T>(f: impl FnOnce() -> T) -> (T, usize) {
    LOOKS.with(|l| l.set(0));
    let out = f();
    (out, LOOKS.with(|l| l.get()))
}
pub(crate) fn looked(p: &Path) {
    LOOKS.with(|l| l.set(l.get() + 1));
    // a look at a path on another computer connects to it as well as any asking does
    if names_a_computer(p) {
        asked(p);
    }
}
fn names_a_computer(p: &Path) -> bool {
    matches!(p.components().next(), Some(Component::Prefix(x)) if matches!(x.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..)))
}
/// Whether another computer was asked, by the link at `link` or by a path on that computer.
#[cfg(windows)]
pub(crate) fn asked_another(asked: &[PathBuf], link: &Path) -> bool {
    asked.iter().any(|p| p == link || names_a_computer(p))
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
pub(crate) const FAR_BY_THE_SYSTEMS_WORDS: &str = r"\Device\Mup\127.0.0.1\ow-no-such-folder\x";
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

/// A link's data written as they stand, which `CreateSymbolicLink` does not let every one of them be: a symbolic link,
/// marked as read from its own place or not, or a junction. False where the account may not make one.
#[cfg(windows)]
pub(crate) fn raw_link(at: &Path, to: &str, junction: bool, relative: bool, folder: bool) -> bool {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    fs::create_dir_all(at.parent().unwrap()).unwrap();
    if folder { fs::create_dir(at).unwrap() } else { fs::write(at, b"").unwrap() }
    let name: Vec<u8> = to.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let long = name.len() as u16;
    // where its two names lie, the marks, then each name and a zero
    let mut data: Vec<u8> = [0, long, long + 2, long].iter().flat_map(|n: &u16| n.to_le_bytes()).collect();
    if !junction {
        data.extend(u32::from(relative).to_le_bytes());
    }
    for _ in 0..2 {
        data.extend(&name);
        data.extend([0, 0]);
    }
    let tag: u32 = if junction { 0xA000_0003 } else { 0xA000_000C };
    let all = [tag.to_le_bytes().as_slice(), &(data.len() as u16).to_le_bytes(), &[0, 0], &data].concat();
    let open = fs::OpenOptions::new().write(true).custom_flags(0x0220_0000).open(at).unwrap();
    let mut n = 0;
    // SAFETY: the handle is open and the data are as long as is said, both until the call returns
    let made = unsafe { windows_sys::Win32::System::IO::DeviceIoControl(open.as_raw_handle(), 0x0009_00A4, all.as_ptr().cast(), all.len() as u32, std::ptr::null_mut(), 0, &mut n, std::ptr::null_mut()) } != 0;
    if !made {
        let e = std::io::Error::last_os_error();
        assert!(std::env::var("CI").is_err(), "the link could not be made on a runner: {e}");
        eprintln!("not run here: a symbolic link needs a right this account has not ({e})");
    }
    made
}

/// A link to another computer: by its name, or in the system's own words, which only raw data hold as such.
#[cfg(windows)]
pub(crate) fn far_link(at: &Path, far: &str, folder: bool) -> bool {
    if far.starts_with(r"\\") { symlinked(at, Path::new(far), folder) } else { raw_link(at, far, false, false, folder) }
}

/// Every form of link that names another computer: how it is made at a path, and whether Windows, asked where it leads,
/// connects to that computer (measured on a runner, each form at an address of its own).
#[cfg(windows)]
type Form = (&'static str, bool, fn(&Path) -> bool);
#[cfg(windows)]
pub(crate) const FAR_LINKS: [Form; 13] = [
    ("a file link by the computer's name", true, |p| symlinked(p, Path::new(FAR), false)),
    ("a folder link by the computer's name", true, |p| symlinked(p, Path::new(FAR), true)),
    (r"a folder link to \\?\UNC", true, |p| symlinked(p, Path::new(r"\\?\UNC\127.0.0.1\ow-no-such-folder\x"), true)),
    (r"\Device\Mup", true, |p| raw_link(p, FAR_BY_THE_SYSTEMS_WORDS, false, false, true)),
    (r"\Device\Mup, a file", true, |p| raw_link(p, FAR_BY_THE_SYSTEMS_WORDS, false, false, false)),
    (r"\??\GLOBALROOT\Device\Mup", true, |p| raw_link(p, r"\??\GLOBALROOT\Device\Mup\127.0.0.1\ow-no-such-folder\x", false, false, true)),
    (r"\GLOBAL??\UNC", true, |p| raw_link(p, r"\GLOBAL??\UNC\127.0.0.1\ow-no-such-folder\x", false, false, true)),
    ("a link to a link", true, |p| symlinked(&p.with_file_name("hop"), Path::new(FAR), true) && symlinked(p, Path::new("hop"), true)),
    ("a junction to a link", true, |p| {
        // raw: `mklink` looks at the place it makes a junction to, and connects
        let hop = p.with_file_name("hop");
        symlinked(&hop, Path::new(FAR), true) && raw_link(p, &hop.to_string_lossy().replacen(r"\\?\", r"\??\", 1), true, false, true)
    }),
    // Windows ends these four by itself
    (r"a junction to \??\UNC", false, |p| raw_link(p, r"\??\UNC\127.0.0.1\ow-no-such-folder\x\", true, false, true)),
    (r"a junction to \Device\Mup", false, |p| raw_link(p, r"\Device\Mup\127.0.0.1\ow-no-such-folder\x\", true, false, true)),
    (r"\Device\Mup, from the link's own drive", false, |p| raw_link(p, FAR_BY_THE_SYSTEMS_WORDS, false, true, true)),
    (r"\??\UNC, from the link's own place", false, |p| raw_link(p, r"\??\UNC\127.0.0.1\ow-no-such-folder\x", false, true, true)),
];

/// Who this computer connects to by its file sharing, read from the system's own list of connections: this computer's
/// own number stands for the other computer, and its file sharing answers there. One test at a time listens.
#[cfg(windows)]
pub(crate) struct Ear {
    before: Vec<String>,
    _mine: std::sync::MutexGuard<'static, ()>,
}
#[cfg(windows)]
impl Ear {
    pub(crate) fn new() -> Ear {
        static MINE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _mine = MINE.lock().unwrap_or_else(|e| e.into_inner());
        // a connection that still stands would be used again, and nothing new be seen: Windows ends one after some
        // seconds; those it only remembers are known from before
        let from = std::time::Instant::now();
        while Ear::list().iter().any(|l| l.contains("ESTABLISHED")) && from.elapsed().as_secs() < 60 {
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        Ear { before: Ear::list().iter().map(|l| Ear::own_end(l)).collect(), _mine }
    }
    fn list() -> Vec<String> {
        let out = std::process::Command::new("netstat").args(["-n", "-p", "TCP"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).lines().filter(|l| l.split_whitespace().nth(2) == Some("127.0.0.1:445")).map(str::to_string).collect()
    }
    fn own_end(line: &str) -> String {
        line.split_whitespace().nth(1).unwrap_or_default().to_string()
    }
    /// Whether anyone connected since this began.
    pub(crate) fn heard(&self) -> bool {
        Ear::list().iter().any(|l| !self.before.contains(&Ear::own_end(l)))
    }
    /// The control, at the end: a path that names the computer is heard. False where nothing answers there.
    pub(crate) fn hears(&self) -> bool {
        let _ = fs::metadata(FAR);
        let heard = self.heard();
        assert!(heard || std::env::var("CI").is_err(), "the control: a contact is not heard on a runner");
        if !heard {
            eprintln!("nothing is shown here: this computer's file sharing does not answer");
        }
        heard
    }
}

/// Whether `p` is opened whole, no link on it.
#[cfg(windows)]
pub(crate) fn is_opened_whole(p: &Path) -> bool {
    on_windows::is_opened_whole(p)
}

static OLDER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// While this is held, Windows is as it is (`older` false), or as one that can't be told to stop at links. A test that
/// listens too (`Ear`) takes this first.
pub(crate) struct Mode(#[allow(dead_code)] std::sync::MutexGuard<'static, ()>);
impl Mode {
    pub(crate) fn new(older: bool) -> Mode {
        static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let mode = Mode(ONE.lock().unwrap_or_else(|e| e.into_inner()));
        mode.be(older);
        mode
    }
    pub(crate) fn be(&self, older: bool) {
        OLDER.store(older, std::sync::atomic::Ordering::SeqCst);
    }
}
impl Drop for Mode {
    fn drop(&mut self) {
        OLDER.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}
/// A path is about to be opened whole; true: this Windows can't.
#[cfg(windows)]
pub(crate) fn opened(p: &Path) -> bool {
    if names_a_computer(p) {
        asked(p);
    }
    OLDER.load(std::sync::atomic::Ordering::SeqCst)
}

/// A road says the same of a place as asking for it does, and any link stops the opening, whoever's.
#[test]
fn a_road_with_no_link_is_opened_whole_and_any_link_stops_it() {
    let _mode = Mode::new(false);
    let d = Folder::new("whole-road");
    let deep = (0..12).fold("elements".to_string(), |p, i| format!("{p}/a-rather-long-name-{i:02}"));
    d.put("elements/a/Ostrand.json", ELEMENT).put(&format!("{deep}/e.json"), ELEMENT);
    assert!(d.at(&deep).as_os_str().len() > 260, "longer than a path once could be");
    for p in ["elements", "elements/a", "elements/a/Ostrand.json", deep.as_str()] {
        assert_eq!(place(&d.at(p)).ok(), Some(fs::canonicalize(d.at(p)).unwrap()), "{p}");
    }
    #[cfg(windows)]
    assert_eq!(place(&d.at("ELEMENTS/A/ostrand.JSON")).ok(), Some(d.at("elements/a/Ostrand.json")), "as the disk spells it");
    assert!(is_missing(&place(&d.at("elements/none")).unwrap_err()));
    link_folder(&d.at("elements/near"), &d.at("elements/a"));
    for p in ["elements/near", "elements/near/Ostrand.json"] {
        assert_eq!(place(&d.at(p)).is_err(), cfg!(windows), "{p}");
    }
    // and the road with the link is walked, to the same place
    assert_eq!(road(&d.0, &d.at("elements/near/Ostrand.json")).ok(), Some(d.at("elements/a/Ostrand.json")));
}

/// A cloud drive marks each of its files as a link is marked, so a listing asks about each. No link is there, which
/// the opening itself tells: no part of the road is looked at for each of thousands of files.
#[cfg(windows)]
#[test]
fn an_entry_that_is_no_link_is_not_looked_at() {
    let _mode = Mode::new(false);
    let d = Folder::new("looks");
    d.put("elements/a/deep/er/e.json", ELEMENT);
    let at = d.at("elements/a/deep/er/e.json");
    assert_eq!(looks_while(|| road(&d.0, &at).ok()), (Some(at.clone()), 0));
    // the control: from a real link the road is walked, part after part, and followed
    link_folder(&d.at("elements/near"), &d.at("elements/a"));
    let (to, looks) = looks_while(|| road(&d.0, &d.at("elements/near")).ok());
    assert!(to == Some(d.at("elements/a")) && looks > 3, "{to:?} after {looks} looks");
}

/// What a link's own words lead to, each form there is: a place on this computer, whatever way it is said, or no
/// further. On a Windows that stops at links and on one that can't.
#[cfg(windows)]
#[test]
fn a_links_words_are_read_to_the_letter() {
    for older in [false, true] {
        let _mode = Mode::new(older);
        let d = Folder::new("words");
        d.put("near/a.json", ELEMENT).put("elements/b.json", ELEMENT);
        let plain = d.0.to_string_lossy().trim_start_matches(r"\\?\").to_string();
        let (near, from_root) = (format!(r"\??\{plain}\near"), format!(r"{}\near", &plain[2..]));
        let followed = [
            (near.clone(), false), (format!(r"{near}\"), false), (format!(r"\??\{}\near", plain.to_lowercase()), false), (format!(r"\??\{plain}\elements\..\.\near"), false),
            (from_root.clone(), true), (r"..\near".into(), true), (r".\..\\near\.".into(), true),
        ];
        let ended = [
            (r"\??\UNC\host\share\x", false), (r"\??\unc\host\share", false), (r"\??\UNC\host", false), (r"\??\UNC\\host\share", false), (r"\??\GLOBALROOT\Device\Mup\host\share", false),
            (r"\??\Global\UNC\host\share", false), (r"\??\pipe\x", false), (r"\Device\Mup\host\share\x", false), (r"\\?\UNC\host\share", false), (from_root.as_str(), false), (plain.as_str(), false),
        ];
        let leads = |words: &str, relative: bool| {
            let at = d.at("elements/link");
            let made = raw_link(&at, words, false, relative, true);
            let (to, asked) = asked_while(|| road(&d.0, &at.join("a.json")));
            fs::remove_dir(&at).unwrap();
            assert!(!asked.iter().any(|p| p.starts_with(&at) || names_a_computer(p)), "{words}: {asked:?}");
            made.then_some(to)
        };
        for (words, relative) in followed {
            let Some(to) = leads(&words, relative) else { return };
            assert_eq!(to.ok(), Some(d.at("near/a.json")), "{words}, {older}");
        }
        for (words, relative) in ended {
            let Some(to) = leads(words, relative) else { return };
            assert!(matches!(to, Err(Stopped::Elsewhere)), "{words}, {older}: {to:?}");
        }
        // a place that is not there: by the road that was walked, never by the link
        let Some(to) = leads(r"..\near\yet", true) else { return };
        let Err(Stopped::Missing { road, .. }) = to else { panic!("{to:?}") };
        assert_eq!((road.clone(), to_be(&road).ok()), (d.at("near/yet/a.json"), Some(d.at("near/yet/a.json"))));
    }
}

/// A road goes through as many links as Windows follows, and no further.
#[cfg(windows)]
#[test]
fn a_chain_of_links_is_followed_as_far_as_windows_follows_one() {
    let _mode = Mode::new(false);
    let d = Folder::new("chain");
    d.put("end/a.json", ELEMENT);
    let most = on_windows::MOST;
    for n in 0..=most {
        let to = if n == 0 { "end".to_string() } else { format!("l{}", n - 1) };
        if !raw_link(&d.at(&format!("l{n}")), &to, false, true, true) {
            return;
        }
    }
    let ends = |n: usize| (road(&d.0, &d.at(&format!("l{n}"))).ok(), fs::canonicalize(d.at(&format!("l{n}"))).ok());
    assert_eq!(ends(most - 1), (Some(d.at("end")), Some(d.at("end"))), "{most} links");
    assert_eq!(ends(most), (None, None), "one more");
}

/// A folder over the world that nobody may look at is no matter: a link of the world's own is followed all the same.
#[cfg(windows)]
#[test]
fn a_folder_over_the_world_that_refuses_the_look_ends_no_road() {
    let _mode = Mode::new(false);
    let d = Folder::new("over");
    d.put("over/world/near/a.json", ELEMENT).put("over/world/shut/x.json", ELEMENT);
    let home = d.at("over/world");
    link_folder(&d.at("over/world/link"), &d.at("over/world/near"));
    let icacls = |p: &str, how: &[&str]| assert!(std::process::Command::new("icacls").arg(d.at(p).to_string_lossy().trim_start_matches(r"\\?\")).args(how).output().unwrap().status.success());
    icacls("over", &["/deny", "*S-1-1-0:(F)"]);
    let refused = fs::OpenOptions::new().read(true).open(d.at("over")).map(|_| ()).map_err(|e| e.kind());
    let to = road(&home, &home.join("link").join("a.json"));
    icacls("over", &["/remove:d", "*S-1-1-0"]);
    assert_eq!(refused, Err(io::ErrorKind::PermissionDenied), "the control");
    assert_eq!(to.ok(), Some(d.at("over/world/near/a.json")));
}

/// A letter that stands for a folder is read as a link is, and one that stands for another computer's is refused.
#[cfg(windows)]
#[test]
fn a_letter_is_read_for_what_it_stands_for() {
    let mode = Mode::new(false);
    // the share below is this computer's own: no other test may be listening meanwhile
    let _ear = Ear::new();
    let run = |of: &str, args: &[&str]| std::process::Command::new(of).args(args).output().unwrap().status.success();
    let free = |not: &str| ('E'..='Y').rev().map(|l| format!("{l}:")).find(|l| l != not && fs::metadata(format!(r"{l}\")).is_err()).expect("a letter nobody has");
    let d = Folder::new("letters");
    d.put("near/a.json", ELEMENT).put("elements/b.json", ELEMENT);
    let plain = d.0.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let folder = free("");
    assert!(run("subst", &[&folder, &plain]));
    let share = free(&folder);
    let shared = run("net", &["use", &share, &format!(r"\\localhost\{}$", &plain[..1])]);
    let mut said = vec![];
    let mut homes = vec![];
    for older in [false, true] {
        mode.be(older);
        // the folder itself, chosen by a letter
        homes.push([format!(r"{folder}\near"), format!("{share}{}", &plain[2..])].map(|p| (chosen(Path::new(&p)).ok(), fs::canonicalize(&p).ok())));
        for (letter, rest) in [(&folder, r"\near"), (&share, &plain[2..])] {
            let at = d.at("elements/link");
            let made = raw_link(&at, &format!(r"\??\{letter}{rest}"), false, false, true);
            said.push(made.then(|| road(&d.0, &at)));
            fs::remove_dir(&at).unwrap();
        }
    }
    run("net", &["use", &share, "/delete", "/y"]);
    run("subst", &[&folder, "/d"]);
    assert!(shared || std::env::var("CI").is_err(), "the share's letter");
    for [by_folder, by_share] in homes {
        assert_eq!(by_folder, (Some(d.at("near")), Some(d.at("near"))), "chosen by a folder's letter");
        assert!(by_share.0 == by_share.1 && by_share.0.is_some() == shared, "chosen by a share's letter: {by_share:?}");
    }
    for (n, to) in said.into_iter().enumerate() {
        match to {
            None => return,
            Some(to) if n % 2 == 0 => assert_eq!(to.ok(), Some(d.at("near")), "a folder's letter"),
            Some(to) => assert!(!shared || matches!(to, Err(Stopped::Elsewhere)), "a share's letter: {to:?}"),
        }
    }
}
