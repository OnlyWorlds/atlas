// What Windows does on each road when a link to another computer lies on it. One file, no crates.
// Each case has an address of its own, given to this machine beforehand, and its file sharing answers there: so the
// list of connections says which cases reached it. (Port 445 is not let go to a listener on a runner.)
use std::collections::BTreeMap;
use std::ffi::c_void;
use std::fs;
use std::io::Read;
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type H = *mut c_void;
#[link(name = "kernel32")]
extern "system" {
    fn CreateFileW(n: *const u16, a: u32, s: u32, sec: *const c_void, d: u32, f: u32, t: H) -> H;
    fn DeviceIoControl(h: H, code: u32, i: *const c_void, il: u32, o: *mut c_void, ol: u32, r: *mut u32, ov: *mut c_void) -> i32;
    fn CloseHandle(h: H) -> i32;
    fn GetFileAttributesW(n: *const u16) -> u32;
    fn GetDriveTypeW(n: *const u16) -> u32;
    fn MoveFileExW(a: *const u16, b: *const u16, f: u32) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn QueryDosDeviceW(n: *const u16, o: *mut u16, l: u32) -> u32;
    fn GetFinalPathNameByHandleW(h: H, o: *mut u16, l: u32, f: u32) -> u32;
}
#[link(name = "ntdll")]
extern "system" {
    fn NtCreateFile(h: *mut H, a: u32, oa: *const Attr, io: *mut [usize; 2], size: *const i64, fa: u32, share: u32, disp: u32, opt: u32, ea: *const c_void, eal: u32) -> i32;
}
#[repr(C)]
struct Name {
    len: u16,
    most: u16,
    buf: *const u16,
}
#[repr(C)]
struct Attr {
    len: u32,
    root: H,
    name: *const Name,
    flags: u32,
    sd: *const c_void,
    qos: *const c_void,
}
/// The whole path opened in one, with the system told to stop at the first link of any kind on it.
fn open_unlinked(nt: &str) -> Result<H, u32> {
    let w: Vec<u16> = nt.encode_utf16().collect();
    let name = Name { len: (w.len() * 2) as u16, most: (w.len() * 2) as u16, buf: w.as_ptr() };
    let at = Attr { len: std::mem::size_of::<Attr>() as u32, root: std::ptr::null_mut(), name: &name, flags: 0x40 | 0x1000, sd: std::ptr::null(), qos: std::ptr::null() };
    let (mut h, mut io) = (std::ptr::null_mut(), [0usize; 2]);
    let st = unsafe { NtCreateFile(&mut h, 0x0010_0080, &at, &mut io, std::ptr::null(), 0, 7, 1, 0x4020, std::ptr::null(), 0) };
    if st == 0 { Ok(h) } else { Err(st as u32) }
}
fn device_of(p: &Path) -> Option<String> {
    let s = p.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let drive: Vec<u16> = s[..2].encode_utf16().chain([0]).collect();
    let mut b = [0u16; 512];
    let n = unsafe { QueryDosDeviceW(drive.as_ptr(), b.as_mut_ptr(), 512) } as usize;
    if n == 0 { return None }
    let end = b.iter().position(|c| *c == 0)?;
    Some(format!("{}{}", String::from_utf16_lossy(&b[..end]), &s[2..]))
}
fn unlinked(p: &Path) -> String {
    let s = p.to_string_lossy();
    by(&format!(r"\??\{}", s.trim_start_matches(r"\\?\")))
}
fn by_device(p: &Path) -> String {
    device_of(p).map(|nt| by(&nt)).unwrap_or_else(|| "no device".into())
}
fn by(nt: &str) -> String {
    match open_unlinked(nt) {
        Ok(h) => {
            let mut b = vec![0u16; 1024];
            let n = unsafe { GetFinalPathNameByHandleW(h, b.as_mut_ptr(), 1024, 0) } as usize;
            unsafe { CloseHandle(h) };
            format!("ok {}", String::from_utf16_lossy(&b[..n]))
        }
        Err(st) => format!("{st:#x}"),
    }
}
fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain([0]).collect()
}
fn last() -> String {
    format!("{}", std::io::Error::last_os_error().raw_os_error().unwrap_or(0))
}
fn said<T>(r: std::io::Result<T>) -> String {
    match r {
        Ok(_) => "ok".into(),
        Err(e) => e.raw_os_error().map(|c| c.to_string()).unwrap_or_else(|| format!("{:?}", e.kind())),
    }
}

/// The link's own data written as it is: a symbolic link (`flags` 0: absolute, 1: relative) or a junction.
fn raw(at: &Path, to: &str, junction: bool, flags: u32, folder: bool) -> Result<(), String> {
    if folder { fs::create_dir(at).map_err(|e| e.to_string())? } else { fs::write(at, b"").map_err(|e| e.to_string())? }
    let t: Vec<u8> = to.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
    let mut body = vec![];
    let n = t.len() as u16;
    // the substitute name, a zero, the print name, a zero
    for v in [0u16, n, n + 2, n] {
        body.extend_from_slice(&v.to_le_bytes());
    }
    if !junction {
        body.extend_from_slice(&flags.to_le_bytes());
    }
    body.extend_from_slice(&t);
    body.extend_from_slice(&[0, 0]);
    body.extend_from_slice(&t);
    body.extend_from_slice(&[0, 0]);
    let mut buf = vec![];
    buf.extend_from_slice(&(if junction { 0xA000_0003u32 } else { 0xA000_000Cu32 }).to_le_bytes());
    buf.extend_from_slice(&(body.len() as u16).to_le_bytes());
    buf.extend_from_slice(&[0, 0]);
    buf.extend_from_slice(&body);
    unsafe {
        let w = wide(at);
        let h = CreateFileW(w.as_ptr(), 0x4000_0000, 7, std::ptr::null(), 3, 0x0220_0000, std::ptr::null_mut());
        if h as isize == -1 {
            return Err(format!("open {}", last()));
        }
        let mut r = 0;
        let ok = DeviceIoControl(h, 0x0009_00A4, buf.as_ptr() as *const c_void, buf.len() as u32, std::ptr::null_mut(), 0, &mut r, std::ptr::null_mut());
        let e = last();
        CloseHandle(h);
        if ok == 0 { Err(format!("set {e}")) } else { Ok(()) }
    }
}
fn lnk(at: &Path, to: &str, folder: bool) -> Result<(), String> {
    use std::os::windows::fs::{symlink_dir, symlink_file};
    (if folder { symlink_dir(to, at) } else { symlink_file(to, at) }).map_err(|e| e.to_string())
}

type Make = fn(&Path, &str) -> Result<(), String>;
fn forms() -> Vec<(&'static str, bool, Make)> {
    vec![
        (r"file link \\host\share", false, |p, h| lnk(p, &format!(r"\\{h}\share\x"), false)),
        (r"folder link \\host\share", true, |p, h| lnk(p, &format!(r"\\{h}\share\x"), true)),
        (r"folder link \\?\UNC\host", true, |p, h| lnk(p, &format!(r"\\?\UNC\{h}\share\x"), true)),
        (r"link \Device\Mup, made as others", true, |p, h| lnk(p, &format!(r"\Device\Mup\{h}\share\x"), true)),
        (r"raw link \Device\Mup, absolute", true, |p, h| raw(p, &format!(r"\Device\Mup\{h}\share\x"), false, 0, true)),
        (r"raw link \Device\Mup, relative", true, |p, h| raw(p, &format!(r"\Device\Mup\{h}\share\x"), false, 1, true)),
        (r"raw link \??\UNC\host", true, |p, h| raw(p, &format!(r"\??\UNC\{h}\share\x"), false, 0, true)),
        (r"raw link \??\UNC\host, relative", true, |p, h| raw(p, &format!(r"\??\UNC\{h}\share\x"), false, 1, true)),
        (r"raw link \??\GLOBALROOT\Device\Mup", true, |p, h| raw(p, &format!(r"\??\GLOBALROOT\Device\Mup\{h}\share\x"), false, 0, true)),
        (r"raw link \GLOBAL??\UNC", true, |p, h| raw(p, &format!(r"\GLOBAL??\UNC\{h}\share\x"), false, 0, true)),
        (r"junction \??\UNC\host", true, |p, h| raw(p, &format!(r"\??\UNC\{h}\share\x\"), true, 0, true)),
        (r"junction \Device\Mup", true, |p, h| raw(p, &format!(r"\Device\Mup\{h}\share\x\"), true, 0, true)),
        ("link to a link", true, |p, h| {
            let hop = p.with_file_name("hop");
            lnk(&hop, &format!(r"\\{h}\share\x"), true)?;
            lnk(p, "hop", true)
        }),
        ("junction to a link", true, |p, h| {
            let hop = p.with_file_name("hop");
            lnk(&hop, &format!(r"\\{h}\share\x"), true)?;
            raw(p, &format!(r"\??\{}", hop.display()), true, 0, true)
        }),
        ("folder link, its own list denies everyone", true, |p, h| {
            lnk(p, &format!(r"\\{h}\share\x"), true)?;
            let o = std::process::Command::new("icacls").arg(p).args(["/deny", "*S-1-1-0:(F)", "/L"]).output().map_err(|e| e.to_string())?;
            if o.status.success() { Ok(()) } else { Err(format!("{o:?}")) }
        }),
    ]
}

type Road = fn(&Path) -> String;
fn roads() -> Vec<(&'static str, Road)> {
    fn w() -> fs::OpenOptions {
        let mut o = fs::OpenOptions::new();
        o.write(true).create_new(true);
        o
    }
    vec![
        ("read_dir of its folder, metadata of entry", |p| fs::read_dir(p.parent().unwrap()).unwrap().map(|d| said(d.unwrap().metadata())).collect::<Vec<_>>().join("+")),
        ("symlink_metadata", |p| said(fs::symlink_metadata(p))),
        ("GetFileAttributesW", |p| { let a = unsafe { GetFileAttributesW(wide(p).as_ptr()) }; if a == u32::MAX { last() } else { format!("{a:#x}") } }),
        ("read_link", |p| match fs::read_link(p) { Ok(t) => t.display().to_string().chars().take(14).collect(), Err(e) => said::<()>(Err(e)) }),
        ("canonicalize", |p| said(fs::canonicalize(p))),
        ("metadata", |p| said(fs::metadata(p))),
        ("File::open", |p| said(fs::File::open(p))),
        ("read_dir through it", |p| said(fs::read_dir(p))),
        ("opened whole, stopping at links", |p| unlinked(p)),
        ("a name in it, stopping at links", |p| unlinked(&p.join("a.json"))),
        ("create_new at it", |p| said(w().open(p))),
        ("create_dir at it", |p| said(fs::create_dir(p))),
        ("symlink_metadata of a name in it", |p| said(fs::symlink_metadata(p.join("a.json")))),
        ("GetFileAttributesW of a name in it", |p| { let a = unsafe { GetFileAttributesW(wide(&p.join("a.json")).as_ptr()) }; if a == u32::MAX { last() } else { format!("{a:#x}") } }),
        ("read_link of a name in it", |p| said(fs::read_link(p.join("a.json")))),
        ("canonicalize of a name in it", |p| said(fs::canonicalize(p.join("a.json")))),
        ("create_new in it", |p| said(w().open(p.join("a.json")))),
        ("a file moved over it", |p| { let s = p.with_file_name("staged"); fs::write(&s, b"x").unwrap(); let ok = unsafe { MoveFileExW(wide(&s).as_ptr(), wide(p).as_ptr(), 9) }; if ok != 0 { "ok".into() } else { last() } }),
        ("remove_file", |p| said(fs::remove_file(p))),
        ("remove_dir", |p| said(fs::remove_dir(p))),
    ]
}

fn contacts() {
    let heard: Arc<Mutex<BTreeMap<Ipv4Addr, (usize, String)>>> = Default::default();
    let h = heard.clone();
    if std::env::args().nth(2).as_deref() == Some("table") {
        // this machine's own file sharing answers; who was connected to is read from the system's list of connections
        std::thread::spawn(move || loop {
            let o = std::process::Command::new("netstat").args(["-n", "-p", "TCP"]).output().unwrap();
            for line in String::from_utf8_lossy(&o.stdout).lines() {
                let w: Vec<&str> = line.split_whitespace().collect();
                if let Some(ip) = w.get(2).and_then(|a| a.strip_suffix(":445")).and_then(|a| a.parse().ok()) {
                    *h.lock().unwrap().entry(ip).or_default() = (1, "netstat".into());
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        });
    } else {
    let from = Instant::now();
    let l = loop {
        match TcpListener::bind("0.0.0.0:445") {
            Ok(l) => break l,
            Err(e) if from.elapsed() > Duration::from_secs(90) => panic!("port 445 is not let go: {e}"),
            Err(_) => std::thread::sleep(Duration::from_secs(1)),
        }
    };
    println!("port 445 is ours after {:?}", from.elapsed());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let h = h.clone();
            std::thread::spawn(move || {
                let mut s = s;
                let Ok(SocketAddr::V4(at)) = s.local_addr() else { return };
                h.lock().unwrap().entry(*at.ip()).or_default().0 += 1;
                let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
                let mut b = [0u8; 64];
                let n = s.read(&mut b).unwrap_or(0);
                let word: String = b[..n].iter().skip(4).take(4).map(|c| if c.is_ascii_graphic() { *c as char } else { '.' }).collect();
                h.lock().unwrap().entry(*at.ip()).or_default().1 = word;
            });
        }
    });
    }
    let base = std::env::temp_dir().canonicalize().unwrap().join("ow-links-probe");
    let base = PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\").to_string());
    fs::create_dir_all(&base).unwrap();
    // the control: a path that names the computer outright is heard
    for ip in [Ipv4Addr::new(10, 200, 99, 1), Ipv4Addr::LOCALHOST] {
        let from = Instant::now();
        let early = heard.lock().unwrap().contains_key(&ip);
        let r = said(fs::metadata(format!(r"\\{ip}\share\x")));
        let took = from.elapsed();
        std::thread::sleep(Duration::from_millis(1200));
        println!("control: metadata of {ip}: {r}, {took:?}, heard before {early}, after {:?}", heard.lock().unwrap().get(&ip));
    }
    let (forms, roads) = (forms(), roads());
    let rows: Vec<_> = forms.iter().enumerate().map(|(fi, (form, _, make))| {
        let (make, base, heard) = (*make, base.clone(), heard.clone());
        let form = form.to_string();
        let roads: Vec<(&'static str, Road)> = roads.iter().map(|r| (r.0, r.1)).collect();
        std::thread::spawn(move || {
            let mut out = vec![];
            for (ri, (_, road)) in roads.iter().enumerate() {
                let ip = Ipv4Addr::new(10, 200, fi as u8, 1 + ri as u8);
                let d = base.join(format!("{fi}-{ri}"));
                fs::create_dir_all(&d).unwrap();
                let at = d.join("far");
                if let Err(e) = make(&at, &ip.to_string()) {
                    out.push(format!("not made: {e}"));
                    continue;
                }
                std::thread::sleep(Duration::from_millis(100));
                let early = heard.lock().unwrap().contains_key(&ip);
                let from = Instant::now();
                let r = road(&at);
                let took = from.elapsed().as_millis();
                std::thread::sleep(Duration::from_millis(1200));
                let got = heard.lock().unwrap().get(&ip).cloned();
                out.push(format!("{} ({r}; {took} ms){}", got.map(|(n, w)| format!("CONTACT x{n} [{w}]")).unwrap_or_else(|| "none".into()), if early { " EARLY" } else { "" }));
            }
            (form, out)
        })
    }).collect();
    for t in rows {
        let (form, out) = t.join().unwrap();
        println!("\n## {form}");
        for ((road, _), o) in roads.iter().zip(out) {
            println!("| {road} | {o} |");
        }
    }
}

fn unlinked_share(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    open_unlinked(&format!(r"\Device\Mup{}", &s[1..])).map(|_| "ok".to_string()).unwrap_or_else(|e| format!("{e:#x}"))
}
fn shapes() {
    // plain file systems and shares: what a look at a link answers where there is none
    for at in std::env::args().skip(2) {
        let d = PathBuf::from(&at);
        let (f, g) = (d.join("plain.txt"), d.join("folder"));
        let _ = fs::write(&f, b"x");
        let _ = fs::create_dir(&g);
        println!("\n{at}: drive type {}", unsafe { GetDriveTypeW(wide(&PathBuf::from(format!("{}\\", &at[..2]))).as_ptr()) });
        println!("  canonicalize {:?}", fs::canonicalize(&d).map_err(|e| e.raw_os_error()));
        for (what, p) in [("file", f), ("folder", g), ("missing", d.join("no")), ("under missing", d.join("no").join("x")), ("under a file", d.join("plain.txt").join("x"))] {
            let a = unsafe { GetFileAttributesW(wide(&p).as_ptr()) };
            println!("  {what}: read_link {}, attributes {}, canonicalize {}, whole {}, made a link here {:?}", said(fs::read_link(&p)), if a == u32::MAX { last() } else { format!("{a:#x}") }, said(fs::canonicalize(&p)), if at.starts_with(r"\\") { unlinked_share(&p) } else { unlinked(&p) }, lnk(&d.join(format!("l-{}", what.replace(' ', "-"))), "plain.txt", false));
        }
    }
}

/// A link written with a root and no drive, by the two marks it can bear: where it leads.
fn near() {
    let show = |r: std::io::Result<PathBuf>| r.map(|p| p.display().to_string()).unwrap_or_else(|e| format!("error {:?}", e.raw_os_error()));
    for at in std::env::args().skip(2) {
        let p = PathBuf::from(&at);
        for q in [p.clone(), p.join("kept.json")] {
            let whole = q.to_string_lossy().strip_prefix(r"\\").map(|r| by(&format!(r"\Device\Mup\{r}"))).unwrap_or_default();
            println!("{}\n  link {} symlink_metadata {} canonicalize {} whole {whole} metadata {} read_dir {:?}", q.display(), show(fs::read_link(&q)), said(fs::symlink_metadata(&q)), show(fs::canonicalize(&q)), said(fs::metadata(&q)), fs::read_dir(&q).map(|d| d.map(|e| e.unwrap().file_name()).collect::<Vec<_>>()).map_err(|e| e.raw_os_error()));
        }
    }
}
fn rooted() {
    let d = std::env::temp_dir().canonicalize().unwrap().join("ow-rooted");
    let d = PathBuf::from(d.to_string_lossy().trim_start_matches(r"\\?\").to_string());
    fs::create_dir_all(d.join("inside")).unwrap();
    let says = d.join("inside").to_string_lossy()[2..].to_string();
    println!("target {says}");
    for (name, r) in [("made as others", lnk(&d.join("a"), &says, true)), ("raw relative", raw(&d.join("b"), &says, false, 1, true)), ("raw absolute", raw(&d.join("c"), &says, false, 0, true))] {
        let p = d.join(match name { "made as others" => "a", "raw relative" => "b", _ => "c" });
        println!("{name}: {r:?} read_link {:?} canonicalize {:?}", fs::read_link(&p), fs::canonicalize(&p));
    }
}

fn cost() {
    let t = std::env::temp_dir().canonicalize().unwrap();
    println!("by its device: {:?} {}", device_of(&t), unlinked(&t));
    println!("by its letter: {:?}", open_unlinked(&format!(r"\??\{}", t.to_string_lossy().trim_start_matches(r"\\?\"))).map(|_| "ok").map_err(|e| format!("{e:#x}")));
    let d = std::env::temp_dir().canonicalize().unwrap().join("ow-cost").join("elements").join("character");
    fs::create_dir_all(&d).unwrap();
    let all: Vec<PathBuf> = (0..2500).map(|i| d.join(format!("name-{i}.json"))).collect();
    for p in &all {
        fs::write(p, vec![b'x'; 1500]).unwrap();
    }
    let t2 = t.join("ow-cost");
    let _ = fs::remove_dir(t2.join("j"));
    println!("a junction in it: made {:?}; at it {}, under it {}, by its device {}", raw(&t2.join("j"), &format!(r"\??\{}\", t2.join("elements").to_string_lossy().trim_start_matches(r"\\?\")), true, 0, true), unlinked(&t2.join("j")), unlinked(&t2.join("j").join("character")), by_device(&t2.join("j").join("character")));
    let looks: Vec<(&str, fn(&Path))> = vec![
        ("canonicalize", |p| { fs::canonicalize(p).unwrap(); }),
        ("metadata", |p| { fs::metadata(p).unwrap(); }),
        ("symlink_metadata", |p| { fs::symlink_metadata(p).unwrap(); }),
        ("read_link", |p| { fs::read_link(p).unwrap_err(); }),
        ("GetFileAttributesW", |p| { assert!(unsafe { GetFileAttributesW(wide(p).as_ptr()) } != u32::MAX); }),
        ("opened whole, stopping at links", |p| { let r = unlinked(p); assert!(r.starts_with("ok"), "{r}"); }),
        ("the same by its device", |p| { let r = by_device(p); assert!(r.starts_with("ok"), "{r}"); }),
        ("three looks at attributes", |p| { for q in [p.parent().unwrap().parent().unwrap(), p.parent().unwrap(), p] { assert!(unsafe { GetFileAttributesW(wide(q).as_ptr()) } & 0x400 == 0); } }),
        ("open and read", |p| { fs::read(p).unwrap(); }),
    ];
    for (name, look) in looks {
        let mut t: Vec<u128> = (0..7).map(|_| { let f = Instant::now(); all.iter().for_each(|p| look(p)); f.elapsed().as_micros() }).collect();
        t.sort();
        println!("{name}: {} us for 2,500 (middle of seven; {} to {})", t[3], t[0], t[6]);
    }
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("contacts") => contacts(),
        Some("shapes") => shapes(),
        Some("rooted") => rooted(),
        Some("near") => near(),
        _ => cost(),
    }
}
