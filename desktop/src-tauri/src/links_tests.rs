use super::*;
use crate::folder_world::tests::Folder;
use std::cell::{Cell, RefCell};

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
    unlinked(p).is_some()
}

/// The quick road and the asking say the same of a place, and the quick one says nothing where a link is, whoever's.
#[test]
fn a_road_with_no_link_is_opened_whole_and_any_link_stops_it() {
    let d = Folder::new("whole-road");
    let deep = (0..12).fold("elements".to_string(), |p, i| format!("{p}/a-rather-long-name-{i:02}"));
    d.put("elements/a/Ostrand.json", ELEMENT).put(&format!("{deep}/e.json"), ELEMENT);
    assert!(d.at(&deep).as_os_str().len() > 260, "longer than a path once could be");
    for p in ["elements", "elements/a", "elements/a/Ostrand.json", deep.as_str()] {
        assert_eq!(unlinked(&d.at(p)), fs::canonicalize(d.at(p)).ok(), "{p}");
        assert!(unlinked(&d.at(p)).is_some(), "{p}");
    }
    #[cfg(windows)]
    assert_eq!(unlinked(&d.at("ELEMENTS/A/ostrand.JSON")), Some(d.at("elements/a/Ostrand.json")), "as the disk spells it");
    assert_eq!(unlinked(&d.at("elements/none")), None);
    link_folder(&d.at("elements/near"), &d.at("elements/a"));
    for p in ["elements/near", "elements/near/Ostrand.json"] {
        assert_eq!(unlinked(&d.at(p)).is_none(), cfg!(windows), "{p}");
    }
    // and the road with the link is walked, to the same place
    assert_eq!(road(&d.0, &d.at("elements/near/Ostrand.json")).ok(), Some(d.at("elements/a/Ostrand.json")));
}

/// A cloud drive marks each of its files as a link is marked, so a listing asks about each. No link is there, which
/// one look tells: the road from the drive's root down to it is not walked for every file.
#[test]
fn an_entry_that_is_no_link_is_looked_at_once() {
    let d = Folder::new("looks");
    d.put("elements/a/deep/er/e.json", ELEMENT);
    let at = d.at("elements/a/deep/er/e.json");
    let known = |p: &Path| leads_to(&d.0, p.parent().unwrap(), p).ok();
    assert_eq!(looks_while(|| known(&at)), (Some(at.clone()), 1));
    // the control: from a real link the road is walked, part after part, and followed
    link_folder(&d.at("elements/near"), &d.at("elements/a"));
    let (to, looks) = looks_while(|| known(&d.at("elements/near")));
    assert!(to == Some(d.at("elements/a")) && looks > 3, "{to:?} after {looks} looks");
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
