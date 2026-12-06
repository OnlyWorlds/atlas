//! A test tool, built only with the feature `test-build` (S7): runs a command inside a job object
//! that ends its processes when the job closes, the way an AI app may hold its servers.
//!
//!   ow-jobrun breakaway <exe> [args...]   the job allows breakaway (JOB_OBJECT_LIMIT_BREAKAWAY_OK)
//!   ow-jobrun none <exe> [args...]        the job allows none
//!
//! The command inherits this tool's standard handles. The job closes when this tool ends (killed
//! by its pid, or when the command exits).

#[cfg(windows)]
fn main() {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::*;
    use windows_sys::Win32::System::Console::*;
    use windows_sys::Win32::System::JobObjects::*;
    use windows_sys::Win32::System::Threading::*;

    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("ow-jobrun breakaway|none <exe> [args...]");
        std::process::exit(2);
    }
    let breakaway = args[0] == "breakaway";
    let quote = |a: &str| {
        if !a.is_empty() && !a.contains([' ', '\t', '"']) {
            a.to_string()
        } else {
            format!("\"{}\"", a.replace('"', "\\\""))
        }
    };
    let cmdline: String = args[1..].iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ");
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | if breakaway { JOB_OBJECT_LIMIT_BREAKAWAY_OK } else { 0 };
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const c_void, std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
        let mut si: STARTUPINFOW = std::mem::zeroed();
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let mut w: Vec<u16> = std::ffi::OsStr::new(&cmdline).encode_wide().chain(Some(0)).collect();
        if CreateProcessW(std::ptr::null(), w.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 1, CREATE_SUSPENDED, std::ptr::null(), std::ptr::null(), &si, &mut pi) == 0 {
            eprintln!("could not start: {}", std::io::Error::last_os_error());
            std::process::exit(2);
        }
        AssignProcessToJobObject(job, pi.hProcess);
        ResumeThread(pi.hThread);
        println!("{{\"child\": {}}}", pi.dwProcessId);
        WaitForSingleObject(pi.hProcess, INFINITE);
        let mut code = 0u32;
        GetExitCodeProcess(pi.hProcess, &mut code);
        CloseHandle(job);
        std::process::exit(code as i32);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows only");
    std::process::exit(2);
}
