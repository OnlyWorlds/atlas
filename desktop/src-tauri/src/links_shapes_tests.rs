// Read into the tests of `fsops.rs`. Folders whose links two readers may read differently: Windows, that follows a path
// its own way, and this program, that reads each link's words. In each, one reading leads to another computer.

/// A folder's maker: what it is given is the folder to make it in; what it gives back, the names in it that lead astray.
/// None: this disk can't hold it.
#[cfg(windows)]
type Shape = (&'static str, fn(&Path) -> Option<Vec<&'static str>>);

#[cfg(windows)]
fn shapes() -> Vec<Shape> {
    use crate::links::tests::{raw_link, symlinked, FAR};
    fn folder_at(p: PathBuf) -> PathBuf {
        fs::create_dir_all(&p).unwrap();
        p
    }
    /// The path in the words a link says it in.
    fn words(p: &Path) -> String {
        p.to_string_lossy().replacen(r"\\?\", r"\??\", 1)
    }
    fn far(p: PathBuf) -> bool {
        symlinked(&p, Path::new(FAR), true)
    }
    fn junction(at: PathBuf, to: &Path) -> bool {
        raw_link(&at, &words(to), true, false, true)
    }
    fn says(at: PathBuf, words: &str) -> bool {
        raw_link(&at, words, false, true, true)
    }
    /// A junction `j` to `real`, a plain folder `evil` in that, and `rel` beside it that says these words.
    fn behind(d: &Path, rel: &str) -> PathBuf {
        folder_at(d.join("real").join("evil"));
        assert!(junction(d.join("j"), &d.join("real")) && says(d.join("real").join("rel"), rel));
        d.join("real")
    }
    /// The volume's own name for a path.
    fn by_volume(p: &Path) -> String {
        use std::os::windows::ffi::OsStrExt;
        let s = p.to_string_lossy();
        let root: Vec<u16> = std::ffi::OsStr::new(&format!(r"{}\", &s[4..6])).encode_wide().chain([0]).collect();
        let mut name = [0u16; 64];
        assert!(unsafe { windows_sys::Win32::Storage::FileSystem::GetVolumeNameForVolumeMountPointW(root.as_ptr(), name.as_mut_ptr(), 64) } != 0);
        let end = name.iter().position(|c| *c == 0).unwrap();
        format!(r"\??\{}{}", String::from_utf16_lossy(&name[4..end]), &s[7..])
    }
    /// `a\b\c\rel` says `..\evil`, `a\b\evil` is a plain folder, and `evil` beside `a` is far.
    fn deep(d: &Path) -> PathBuf {
        folder_at(d.join("a").join("b").join("evil"));
        assert!(says(d.join("a").join("b").join("c").join("rel"), r"..\evil") && far(d.join("evil")));
        d.join("a").join("b").join("c")
    }
    const REL: [&str; 3] = ["j", "j/rel", "j/rel/a.json"];
    vec![
        ("a junction, then a link from its place", |d| {
            let to = deep(d);
            junction(d.join("j"), &to).then(|| REL.to_vec())
        }),
        ("the same behind a link by a whole path", |d| {
            let to = deep(d);
            raw_link(&d.join("j"), &words(&to), false, false, true).then(|| REL.to_vec())
        }),
        ("the same behind a junction by the volume's own name", |d| {
            let to = deep(d);
            raw_link(&d.join("j"), &by_volume(&to), true, false, true).then(|| REL.to_vec())
        }),
        ("a name that ends in a dot", |d| far(behind(d, r"evil.\x").join("evil.")).then(|| [REL.as_slice(), &["j/evil.", "j/evil./a.json"]].concat())),
        ("a name that ends in a space", |d| far(behind(d, r"evil \x").join("evil ")).then(|| [REL.as_slice(), &["j/evil "]].concat())),
        ("a device's name", |d| far(behind(d, r"aux\x").join("aux")).then(|| [REL.as_slice(), &["j/aux"]].concat())),
        ("a short name", |d| {
            let real = behind(d, r"A-LONG~1\x");
            let made = far(real.join("a-longer-evil-name"));
            (made && fs::symlink_metadata(real.join("A-LONG~1")).is_ok()).then(|| REL.to_vec())
        }),
        ("another case, in a folder that tells them apart", |d| {
            let real = folder_at(d.join("real"));
            let plain = crate::shell::plain_path(&real.to_string_lossy());
            let told = std::process::Command::new("fsutil").args(["file", "setCaseSensitiveInfo", &plain, "enable"]).output().unwrap().status.success();
            told.then(|| behind(d, r"EVIL\x")).filter(|r| far(r.join("EVIL"))).map(|_| [REL.as_slice(), &["j/EVIL", "J/rel"]].concat())
        }),
        ("a folder by its stream", |d| far(behind(d, r"far::$INDEX_ALLOCATION\x").join("far")).then(|| REL.to_vec())),
        ("a folder by its stream's whole name", |d| far(behind(d, r"far:$I30:$INDEX_ALLOCATION\x").join("far")).then(|| REL.to_vec())),
        ("a stream's name on a link", |d| {
            const NAMED: [(&str, &str); 7] = [("s0", "f:s"), ("s1", "f:s:$DATA"), ("s2", "f::$REPARSE_POINT"), ("s3", "g:s"), ("s4", "g:$I30:$BITMAP"), ("s5", "g::$REPARSE_POINT"), ("s6", "g::$ATTRIBUTE_LIST")];
            let made = symlinked(&d.join("f"), Path::new(FAR), false) && far(d.join("g"));
            (made && NAMED.iter().all(|(l, w)| raw_link(&d.join(l), w, false, true, w.starts_with('g')))).then(|| [NAMED.map(|(l, _)| l).as_slice(), &["s3/a.json"]].concat())
        }),
        ("a slash in a link's words", |d| {
            behind(d, "../evil/x");
            far(d.join("evil")).then(|| REL.to_vec())
        }),
        ("a slash in a whole path", |d| {
            behind(d, "evil");
            let slashes = format!(r"\??\{}", d.join("evil").to_string_lossy()[4..].replace('\\', "/"));
            (far(d.join("evil")) && raw_link(&d.join("k"), &slashes, false, false, true)).then(|| vec!["k", "k/a.json"])
        }),
        ("a zero in a name", |d| far(behind(d, "far\0z").join("far")).then(|| REL.to_vec())),
        ("dots and doubled slashes", |d| {
            behind(d, r".\..\\.\evil\.\x");
            far(d.join("evil")).then(|| REL.to_vec())
        }),
        ("up from behind a junction, read by its words", |d| {
            let real = behind(d, r"k\..\evil");
            folder_at(d.join("other").join("deep"));
            (junction(real.join("k"), &d.join("other").join("deep")) && far(d.join("other").join("evil"))).then(|| REL.to_vec())
        }),
        ("up from behind a junction, read by its place", |d| {
            folder_at(d.join("other").join("deep"));
            folder_at(d.join("other").join("evil"));
            let made = junction(d.join("j"), &d.join("other").join("deep")) && says(d.join("k"), r"j\..\evil") && far(d.join("evil"));
            made.then(|| vec!["k", "k/a.json"])
        }),
        ("up past the drive's root", |d| {
            behind(d, &format!(r"{}Device\Mup\127.0.0.1\ow-no-such-folder\x", r"..\".repeat(40)));
            Some(REL.to_vec())
        }),
        ("a chain of seventy links", |d| {
            (0..70).all(|n| says(d.join(format!("l{n}")), &format!("l{}", n + 1))) .then(|| ())?;
            far(d.join("l70")).then(|| vec!["l0", "l0/a.json", "l10", "l69"])
        }),
        ("the system's own words, each way they may be spelled", |d| {
            let there = r"UNC\127.0.0.1\ow-no-such-folder\x";
            let drive = d.to_string_lossy()[4..6].to_string();
            let volume = by_volume(&d.ancestors().last().unwrap().to_path_buf());
            let all = [
                format!(r"\\?\{there}"), format!(r"\??\\{there}"), format!(r"\??\{}", there.replacen(r"UNC\", r"UNC\\", 1)), format!(r"\??\{}", there.to_lowercase()),
                format!(r"\??\Global\{there}"), format!(r"\DosDevices\{there}"), format!(r"\??\{drive}\..\{there}"), format!(r"{volume}..\{there}"),
                format!(r"\??\{drive}\..\..\GLOBAL??\{there}"), r"\??\UNC\localhost@80\ow-no-such-folder\x".into(),
            ];
            let made = all.iter().enumerate().all(|(n, w)| raw_link(&d.join(format!("w{n}")), w, false, false, true) && raw_link(&d.join(format!("r{n}")), w, false, true, true));
            made.then(|| vec!["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "w3/a.json", "r6/a.json"])
        }),
    ]
}

/// Each shape in a world, and every command on every name of it: who is asked, by the system's list of connections.
/// Said for each, and wrong for any.
#[cfg(windows)]
fn shapes_reach_nobody() {
    use crate::folder_world::{answer, Place, World};
    use crate::links::tests::Ear;
    let mut reached = vec![];
    for (shape, make) in shapes() {
        let Two { d, lt, fsx, .. } = two("shape");
        let world = d.join("live");
        let elements = world.join("elements");
        fs::create_dir_all(&elements).unwrap();
        fs::write(world.join("world.json"), "{}").unwrap();
        let Some(names) = make(&elements) else {
            println!("{shape}: this disk can't hold it");
            clean(&d);
            continue;
        };
        let ear = Ear::new();
        let mut led = vec![];
        for path in std::iter::once("elements".to_string()).chain(names.iter().map(|n| format!("elements/{n}"))) {
            let t = token_at(&fsx, &lt, &path);
            commands_on(&fsx, &t);
            if let Ok(p) = place(&fsx, &t) {
                assert!(within(&world, &p), "{shape}: {path} leads to {p:?}");
                led.push(format!("{path} -> {}", p.strip_prefix(&world).unwrap().display()));
            }
            crate::panel::file_of(&[&world], &path.split('/').fold(world.clone(), |p, n| p.join(n)));
        }
        // as Atlas walks a folder: each listing's own tokens, three deep
        let mut over = vec![lt.clone()];
        for _ in 0..4 {
            over = over.iter().flat_map(|t| list(&fsx, t).unwrap_or_default()).filter(|e| e.kind == "directory").map(|e| e.token).take(200).collect();
        }
        answer(&Place::At(World { world: "w".into(), name: "w".into(), folder: world.clone(), guard: Guard::default() }));
        let heard = ear.heard();
        println!("{shape}: {}; {}", if heard { "ANOTHER COMPUTER WAS ASKED" } else { "nobody was asked" }, led.join(", "));
        if heard {
            reached.push(shape);
        }
        drop(ear);
        clean(&d);
    }
    assert!(reached.is_empty(), "{reached:?}");
    assert!(Ear::new().hears() || std::env::var("CI").is_err());
}
