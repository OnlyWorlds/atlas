//! A test tool, built only with the feature `test-build` (the owner's runs, O-S2 and O-N1). It
//! starts a program in a console of its own that no other process shares, as a double-click or
//! `Start-Process` gives one, but made as a pseudo console (ConPTY), so no window is ever shown,
//! whatever terminal the machine hands new consoles to.
//!
//!   ow-console start <wait-ms> <exe> [args...]  starts it, waits, then looks: is it still attached
//!                                               to a console (AttachConsole to its pid), that
//!                                               console's window, and every top-level window of its
//!                                               pid that is visible (EnumWindows). One line of JSON.
//!                                               The program is left running when it gave its console up.
//!   ow-console run <exe> [args...]              runs it to its end in the console and prints what the
//!                                               console showed (its text, with the console's own
//!                                               escape sequences), then `[exit <code>]`
//!   ow-console icons <exe>                      the number of icons in the file (ExtractIconExW)

#[cfg(windows)]
fn main() {
    use std::ffi::c_void;
    use std::io::Write;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::*;
    use windows_sys::Win32::Storage::FileSystem::ReadFile;
    use windows_sys::Win32::System::Console::*;
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::*;
    use windows_sys::Win32::UI::Shell::ExtractIconExW;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    let wide = |s: &str| -> Vec<u16> { std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect() };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = || -> ! {
        eprintln!("ow-console start <wait-ms> <exe> [args...] | run <exe> [args...] | icons <exe>");
        std::process::exit(2);
    };
    if args.is_empty() {
        usage();
    }
    if args[0] == "icons" {
        if args.len() != 2 {
            usage();
        }
        let p = wide(&args[1]);
        let n = unsafe { ExtractIconExW(p.as_ptr(), -1, std::ptr::null_mut(), std::ptr::null_mut(), 0) };
        // the sizes in icon group 1 (the file's own icon), read from the file as data
        let mut sizes = Vec::new();
        unsafe {
            use windows_sys::Win32::System::LibraryLoader::*;
            let m = LoadLibraryExW(p.as_ptr(), std::ptr::null_mut(), LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE);
            if !m.is_null() {
                let r = FindResourceW(m, 1 as _, 14 as _);
                if !r.is_null() {
                    let len = SizeofResource(m, r) as usize;
                    let d = LockResource(LoadResource(m, r)) as *const u8;
                    if !d.is_null() && len >= 6 {
                        let d = std::slice::from_raw_parts(d, len);
                        let count = u16::from_le_bytes([d[4], d[5]]) as usize;
                        for i in 0..count {
                            let e = 6 + i * 14;
                            if e + 14 <= len {
                                sizes.push(if d[e] == 0 { 256 } else { d[e] as u32 });
                            }
                        }
                    }
                }
                FreeLibrary(m);
            }
        }
        println!("{{\"icons\":{n},\"sizes\":{sizes:?}}}");
        return;
    }
    let (start, wait_ms, cmd): (bool, u64, &[String]) = match args[0].as_str() {
        "start" if args.len() >= 3 => (true, args[1].parse().unwrap_or_else(|_| usage()), &args[2..]),
        "run" if args.len() >= 2 => (false, 0, &args[1..]),
        _ => usage(),
    };
    let quote = |a: &str| {
        if !a.is_empty() && !a.contains([' ', '\t', '"']) {
            a.to_string()
        } else {
            format!("\"{}\"", a.replace('"', "\\\""))
        }
    };
    let line: String = cmd.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ");

    unsafe {
        // the pseudo console's host inherits every inheritable handle of this tool: this tool's own
        // standard handles (its caller's pipes) are not passed on, or the caller would wait on them
        // for as long as that host lives
        for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            let h = GetStdHandle(id);
            if !h.is_null() && h != INVALID_HANDLE_VALUE {
                SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0);
            }
        }
        // the console's two pipes: what is typed into it (nothing), and what it shows
        let (mut in_r, mut in_w, mut out_r, mut out_w): (HANDLE, HANDLE, HANDLE, HANDLE) =
            (std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
        if CreatePipe(&mut in_r, &mut in_w, std::ptr::null(), 0) == 0 || CreatePipe(&mut out_r, &mut out_w, std::ptr::null(), 0) == 0 {
            eprintln!("pipes: {}", std::io::Error::last_os_error());
            std::process::exit(3);
        }
        let mut hpc: HPCON = std::mem::zeroed();
        let hr = CreatePseudoConsole(COORD { X: 120, Y: 40 }, in_r, out_w, 0, &mut hpc);
        if hr != 0 {
            eprintln!("CreatePseudoConsole: 0x{hr:08x}");
            std::process::exit(3);
        }
        CloseHandle(in_r);
        CloseHandle(out_w);
        // what the console shows is read all along, so it never waits on a full pipe
        let out_r_raw = out_r as usize;
        let reader = std::thread::spawn(move || {
            let mut all = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let mut n = 0u32;
                if ReadFile(out_r_raw as HANDLE, buf.as_mut_ptr(), buf.len() as u32, &mut n, std::ptr::null_mut()) == 0 || n == 0 {
                    break;
                }
                all.extend_from_slice(&buf[..n as usize]);
            }
            all
        });

        let mut size = 0usize;
        InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut size);
        let mut list = vec![0u8; size];
        let lp = list.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if InitializeProcThreadAttributeList(lp, 1, 0, &mut size) == 0
            || UpdateProcThreadAttribute(lp, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, hpc as *const c_void, std::mem::size_of::<HPCON>(), std::ptr::null_mut(), std::ptr::null())
                == 0
        {
            eprintln!("attributes: {}", std::io::Error::last_os_error());
            std::process::exit(3);
        }
        let mut si: STARTUPINFOEXW = std::mem::zeroed();
        si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si.lpAttributeList = lp;
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let mut cl = wide(&line);
        // with no standard handles of this tool's to pass on (as Explorer has none at a
        // double-click), the program's are the console's own; a redirected handle of this tool's
        // would otherwise be passed to it whatever the inherit flag says
        let ids = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE];
        let saved: Vec<HANDLE> = ids.iter().map(|&id| GetStdHandle(id)).collect();
        for id in ids {
            SetStdHandle(id, std::ptr::null_mut());
        }
        let made = CreateProcessW(std::ptr::null(), cl.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 0, EXTENDED_STARTUPINFO_PRESENT, std::ptr::null(), std::ptr::null(), &si.StartupInfo, &mut pi);
        let made_error = std::io::Error::last_os_error();
        for (id, h) in ids.iter().zip(saved) {
            SetStdHandle(*id, h);
        }
        if made == 0 {
            eprintln!("CreateProcessW: {made_error}");
            std::process::exit(3);
        }
        CloseHandle(pi.hThread);
        let pid = pi.dwProcessId;

        if !start {
            WaitForSingleObject(pi.hProcess, INFINITE);
            let mut code = 0u32;
            GetExitCodeProcess(pi.hProcess, &mut code);
            // the console draws what it shows on its own timer: its last text is let out first
            std::thread::sleep(std::time::Duration::from_millis(500));
            ClosePseudoConsole(hpc);
            let all = reader.join().unwrap_or_default();
            let mut o = std::io::stdout();
            let _ = o.write_all(&all);
            let _ = writeln!(o, "\n[exit {code}]");
            return;
        }

        std::thread::sleep(std::time::Duration::from_millis(wait_ms));
        let alive = WaitForSingleObject(pi.hProcess, 0) == WAIT_TIMEOUT;
        // this tool's own console (from its parent) is given up, so it can attach to the program's
        FreeConsole();
        let attached = AttachConsole(pid) != 0;
        let attach_error = if attached { 0 } else { GetLastError() };
        let (cw, cw_visible) = if attached {
            let w = GetConsoleWindow();
            (w as usize, !w.is_null() && IsWindowVisible(w) != 0)
        } else {
            (0, false)
        };
        if attached {
            FreeConsole();
        }
        struct Find {
            pid: u32,
            all: u32,
            visible: Vec<usize>,
        }
        unsafe extern "system" fn each(h: HWND, lp: LPARAM) -> BOOL {
            let f = &mut *(lp as *mut Find);
            let mut p = 0u32;
            GetWindowThreadProcessId(h, &mut p);
            if p == f.pid {
                f.all += 1;
                if IsWindowVisible(h) != 0 {
                    f.visible.push(h as usize);
                }
            }
            1
        }
        let mut f = Find { pid, all: 0, visible: vec![] };
        EnumWindows(Some(each), &mut f as *mut Find as LPARAM);
        println!(
            "{{\"pid\":{pid},\"alive\":{alive},\"attached\":{attached},\"attach_error\":{attach_error},\"console_window\":{cw},\"console_window_visible\":{cw_visible},\"windows\":{},\"visible_windows\":{}}}",
            f.all,
            f.visible.len()
        );
        let _ = std::io::stdout().flush();
        // the program is not ended here: one that gave its console up lives on; one still in it
        // is ended with the console
        ClosePseudoConsole(hpc);
        let _ = in_w;
        CloseHandle(pi.hProcess);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("ow-console is for Windows only");
    std::process::exit(2);
}
