//! Processes on Windows: job objects, the detached start of the service (§2c), the sign-in
//! environment, and running another app's command with its whole tree ended on time-out (§2l).

use super::sec::{wide, wide_path, Owned};
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::time::Duration;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::System::Environment::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Threading::*;

pub struct Job(Owned);

impl Job {
    /// A job that ends every process in it when its last handle closes.
    pub fn kill_on_close() -> std::io::Result<Job> {
        unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Job(Owned(h));
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                h,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) == 0
            {
                return Err(std::io::Error::last_os_error());
            }
            Ok(job)
        }
    }
    pub fn assign(&self, process: HANDLE) -> std::io::Result<()> {
        if unsafe { AssignProcessToJobObject(self.0 .0, process) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    pub fn terminate(&self) {
        unsafe { TerminateJobObject(self.0 .0, 1) };
    }
}

/// The environment Windows gives this user at a new sign-in (§2c), as `NAME=value` pairs.
pub fn sign_in_env() -> std::io::Result<Vec<(String, String)>> {
    unsafe {
        let mut tok: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_IMPERSONATE, &mut tok) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let tok = Owned(tok);
        let mut block: *mut c_void = std::ptr::null_mut();
        if CreateEnvironmentBlock(&mut block, tok.0, 0) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let mut out = Vec::new();
        let mut p = block as *const u16;
        loop {
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1;
            }
            if n == 0 {
                break;
            }
            let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
            // entries like "=C:=C:\" are drive cwd markers: kept as they are
            if let Some(i) = s[1..].find('=').map(|i| i + 1) {
                out.push((s[..i].to_string(), s[i + 1..].to_string()));
            }
            p = p.add(n + 1);
        }
        DestroyEnvironmentBlock(block);
        Ok(out)
    }
}

fn env_block(env: &[(String, String)]) -> Vec<u16> {
    let mut sorted: Vec<&(String, String)> = env.iter().collect();
    sorted.sort_by(|a, b| a.0.to_uppercase().cmp(&b.0.to_uppercase()));
    let mut out = Vec::new();
    for (k, v) in sorted {
        out.extend(format!("{k}={v}").encode_utf16());
        out.push(0);
    }
    if out.is_empty() {
        out.push(0);
    }
    out.push(0);
    out
}

/// Quotes one argument by the rules the C runtime reads a command line by.
pub fn quote_arg(a: &str) -> String {
    if !a.is_empty() && !a.contains([' ', '\t', '"', '\n', '\x0b']) {
        return a.to_string();
    }
    let mut out = String::from("\"");
    let mut bs = 0;
    for c in a.chars() {
        match c {
            '\\' => bs += 1,
            '"' => {
                out.push_str(&"\\".repeat(bs * 2 + 1));
                out.push('"');
                bs = 0;
            }
            c => {
                out.push_str(&"\\".repeat(bs));
                bs = 0;
                out.push(c);
            }
        }
    }
    out.push_str(&"\\".repeat(bs * 2));
    out.push('"');
    out
}

pub struct Started {
    pub pid: u32,
    pub process: Owned,
}

/// CreateProcessW with no inherited handles and no standard handles of its own.
fn create(
    app: &Path,
    cmdline: &str,
    cwd: &Path,
    env: &[(String, String)],
    flags: PROCESS_CREATION_FLAGS,
) -> std::io::Result<(Owned, Owned, u32)> {
    unsafe {
        let mut si: STARTUPINFOW = std::mem::zeroed();
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
        si.wShowWindow = 0; // SW_HIDE
        si.hStdInput = std::ptr::null_mut();
        si.hStdOutput = std::ptr::null_mut();
        si.hStdError = std::ptr::null_mut();
        let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
        let app_w = wide_path(app);
        let mut cmd_w = wide(cmdline);
        let cwd_w = wide_path(cwd);
        let block = env_block(env);
        if CreateProcessW(
            app_w.as_ptr(),
            cmd_w.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            0,
            flags | CREATE_UNICODE_ENVIRONMENT,
            block.as_ptr() as *const c_void,
            cwd_w.as_ptr(),
            &si,
            &mut pi,
        ) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok((Owned(pi.hProcess), Owned(pi.hThread), pi.dwProcessId))
    }
}

/// Starts a program detached (§2c): no console, no standard handles, a new process group, and out
/// of the caller's job where the job allows it. Tried with breakaway first, then without.
pub fn start_detached(exe: &Path, args: &[&str], cwd: &Path, env: &[(String, String)]) -> std::io::Result<u32> {
    let mut cmdline = quote_arg(&exe.to_string_lossy());
    for a in args {
        cmdline.push(' ');
        cmdline.push_str(&quote_arg(a));
    }
    let base = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
    match create(exe, &cmdline, cwd, env, base | CREATE_BREAKAWAY_FROM_JOB) {
        Ok((_p, _t, pid)) => Ok(pid),
        Err(e) if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) => {
            let (_p, _t, pid) = create(exe, &cmdline, cwd, env, base)?;
            Ok(pid)
        }
        Err(e) => Err(e),
    }
}

/// Starts a short-lived helper (the verb `launch`) hidden, with no handles, and waits for it.
pub fn run_hidden_wait(exe: &Path, args: &[&str], cwd: &Path, env: &[(String, String)], wait: Duration) -> std::io::Result<u32> {
    let mut cmdline = quote_arg(&exe.to_string_lossy());
    for a in args {
        cmdline.push(' ');
        cmdline.push_str(&quote_arg(a));
    }
    let (p, _t, _pid) = create(exe, &cmdline, cwd, env, CREATE_NO_WINDOW)?;
    unsafe {
        WaitForSingleObject(p.0, wait.as_millis() as u32);
        let mut code = 0u32;
        GetExitCodeProcess(p.0, &mut code);
        Ok(code)
    }
}

pub enum RunOutcome {
    Exited(u32),
    TimedOut,
}

/// Runs a command in a job of its own, its output thrown away, and ends its whole tree past `limit`.
pub fn run_in_job(app: &Path, cmdline: &str, cwd: &Path, env: &[(String, String)], limit: Duration) -> std::io::Result<RunOutcome> {
    let job = Job::kill_on_close()?;
    let (p, t, _pid) = create(app, cmdline, cwd, env, CREATE_SUSPENDED | CREATE_NO_WINDOW)?;
    job.assign(p.0)?;
    unsafe {
        ResumeThread(t.0);
        let r = WaitForSingleObject(p.0, limit.as_millis() as u32);
        if r == WAIT_TIMEOUT {
            job.terminate();
            return Ok(RunOutcome::TimedOut);
        }
        let mut code = 0u32;
        GetExitCodeProcess(p.0, &mut code);
        // anything it left behind in its job ends with the job
        job.terminate();
        Ok(RunOutcome::Exited(code))
    }
}

pub fn system_cmd() -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join("cmd.exe")
}

/// Whether a process is still running, by its pid.
pub fn alive(pid: u32) -> bool {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid);
        if h.is_null() {
            return false;
        }
        let h = Owned(h);
        WaitForSingleObject(h.0, 0) == WAIT_TIMEOUT
    }
}

/// The service, started with no argument, gives up a console that no other process shares (§0:
/// "without a window"; the owner's runs, O-S2). Such a console was made for it alone, by a
/// double-click or `Start-Process`, and its window would stay open for the service's life. A console
/// shared with a shell that started it is kept (the person ran it there), and a start with none (the
/// detached `launch`) has nothing to give up. The standard handles that were the console's are set to
/// none, so a later print goes nowhere rather than to a handle number used again; a redirected handle
/// (a pipe, a file) is kept. Returns whether it gave one up.
pub fn give_up_own_console() -> bool {
    use windows_sys::Win32::System::Console::*;
    unsafe {
        let mut list = [0u32; 4];
        if GetConsoleProcessList(list.as_mut_ptr(), list.len() as u32) != 1 {
            return false;
        }
        let ids = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE];
        let console: Vec<bool> = ids
            .iter()
            .map(|&id| {
                let h = GetStdHandle(id);
                let mut mode = 0u32;
                !h.is_null() && h != INVALID_HANDLE_VALUE && GetConsoleMode(h, &mut mode) != 0
            })
            .collect();
        if FreeConsole() == 0 {
            return false;
        }
        for (id, was) in ids.iter().zip(console) {
            if was {
                SetStdHandle(*id, std::ptr::null_mut());
            }
        }
        true
    }
}
