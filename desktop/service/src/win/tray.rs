//! The tray (spec §2i) and the service's own task dialogs (§2i, §2j): an icon near the clock in
//! two looks, its menu, the stop question, and the first-connect question. Every dialog is the
//! system's own task dialog, titled `OnlyWorlds`, and runs on a thread of its own: no dialog holds
//! up the door.

use super::sec::wide;
use crate::service::{Svc, Ui, UiQuestion};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Controls::*;
use windows_sys::Win32::UI::Shell::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const ICON_ON: &[u8] = include_bytes!("../../icons/tray-on.ico");
const ICON_STOPPED: &[u8] = include_bytes!("../../icons/tray-stopped.ico");

const WM_TRAY: u32 = WM_APP + 1;
const WM_STATE: u32 = WM_APP + 2;
const WM_QUIT_TRAY: u32 = WM_APP + 3;

const ID_STOP_START: usize = 10;
const ID_QUIT: usize = 11;
/// Job 2's §2j: starts the app's program file beside this one.
const ID_OPEN_WINDOW: usize = 12;

const BTN_ALLOW: i32 = 100;
const BTN_ALWAYS: i32 = 101;
const BTN_NOT_NOW: i32 = 102;
const BTN_STOP: i32 = 200;
const BTN_CANCEL: i32 = 201;

struct Shared {
    svc: Svc,
    hwnd: AtomicIsize,
    /// Questions waiting for the dialog, oldest first.
    queue: Mutex<VecDeque<UiQuestion>>,
    wake: Condvar,
    /// Open question dialogs by question id.
    open: Mutex<HashMap<String, isize>>,
    /// The test build's `OW_SERVICE_TRAY_START` with no tray: the window is made, with no icon, no
    /// menu and no dialog, and each Stop is followed by the menu's Start command posted to it.
    headless: bool,
    /// The test build's `OW_SERVICE_TRAY_START`: after each Stop, the menu's Start is posted.
    start_after_stop: bool,
    /// The test build's `OW_SERVICE_TRAY_OPEN`: `Open the window` posted once the window is made.
    open_once: bool,
}

pub struct TrayUi(Arc<Shared>);

static SHARED: Mutex<Option<Arc<Shared>>> = Mutex::new(None);

impl Ui for TrayUi {
    fn state(&self, on: bool) {
        let h = self.0.hwnd.load(Ordering::SeqCst);
        if h != 0 {
            unsafe { PostMessageW(h as HWND, WM_STATE, 0, 0) };
            if self.0.headless && self.0.start_after_stop && !on {
                // O-M1's check: the menu's Start, as the menu sends it (its command id, to the window's
                // own procedure), from a thread that is not the runtime's
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(300));
                    crate::logln!("test: the menu's Start command posted to the tray window");
                    unsafe { PostMessageW(h as HWND, WM_COMMAND, ID_STOP_START, 0) };
                });
            }
        }
    }
    fn ask(&self, q: UiQuestion) {
        if self.0.headless {
            return;
        }
        let mut queue = self.0.queue.lock().unwrap();
        if queue.iter().any(|x| x.id == q.id) || self.0.open.lock().unwrap().contains_key(&q.id) {
            return;
        }
        queue.push_back(q);
        self.0.wake.notify_all();
    }
    fn close_question(&self, id: &str) {
        if self.0.headless {
            return;
        }
        self.0.queue.lock().unwrap().retain(|q| q.id != id);
        if let Some(h) = self.0.open.lock().unwrap().get(id) {
            // a question answered elsewhere: its dialog closes (its own answer is then not taken)
            unsafe { PostMessageW(*h as HWND, WM_CLOSE, 0, 0) };
        }
    }
    fn quit(&self) {
        let h = self.0.hwnd.load(Ordering::SeqCst);
        if h != 0 {
            unsafe {
                let mut r = 0usize;
                SendMessageTimeoutW(h as HWND, WM_QUIT_TRAY, 0, 0, SMTO_ABORTIFHUNG, 1000, &mut r);
            }
        }
    }
}

/// The tray. `headless` (the test build's `OW_SERVICE_TRAY_START` or `OW_SERVICE_TRAY_OPEN` with no
/// tray): its window only. `start_after_stop`: `OW_SERVICE_TRAY_START`. `open_once`: `OW_SERVICE_TRAY_OPEN`.
pub fn start(svc: Svc, headless: bool, start_after_stop: bool, open_once: bool) -> Arc<dyn Ui> {
    let shared = Arc::new(Shared { svc, hwnd: AtomicIsize::new(0), queue: Mutex::new(VecDeque::new()), wake: Condvar::new(), open: Mutex::new(HashMap::new()), headless, start_after_stop, open_once });
    *SHARED.lock().unwrap() = Some(shared.clone());
    let s1 = shared.clone();
    std::thread::spawn(move || tray_thread(s1));
    if !headless {
        let s2 = shared.clone();
        std::thread::spawn(move || question_thread(s2));
    }
    Arc::new(TrayUi(shared))
}

/// An icon from an .ico file's bytes, at the size wanted (the entry nearest it, not smaller where it can be).
fn icon_from(ico: &[u8], size: i32) -> HICON {
    let count = u16::from_le_bytes([ico[4], ico[5]]) as usize;
    let mut best: Option<(i32, usize, usize)> = None;
    for i in 0..count {
        let e = 6 + i * 16;
        if e + 16 > ico.len() {
            break;
        }
        let w = if ico[e] == 0 { 256 } else { ico[e] as i32 };
        let len = u32::from_le_bytes([ico[e + 8], ico[e + 9], ico[e + 10], ico[e + 11]]) as usize;
        let off = u32::from_le_bytes([ico[e + 12], ico[e + 13], ico[e + 14], ico[e + 15]]) as usize;
        let score = if w >= size { w - size } else { 1000 + size - w };
        if best.map(|b| score < b.0).unwrap_or(true) {
            best = Some((score, off, len));
        }
    }
    let Some((_, off, len)) = best else { return std::ptr::null_mut() };
    if off + len > ico.len() {
        return std::ptr::null_mut();
    }
    unsafe { CreateIconFromResourceEx(ico[off..].as_ptr(), len as u32, 1, 0x0003_0000, size, size, LR_DEFAULTCOLOR) }
}

fn set_text(dst: &mut [u16], s: &str) {
    let w: Vec<u16> = s.encode_utf16().take(dst.len() - 1).collect();
    dst[..w.len()].copy_from_slice(&w);
    dst[w.len()] = 0;
}

unsafe fn notify(hwnd: HWND, msg: NOTIFY_ICON_MESSAGE, on: bool) {
    if shared().map(|s| s.headless).unwrap_or(false) {
        return;
    }
    let size = GetSystemMetrics(SM_CXSMICON);
    let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
    nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
    nid.hWnd = hwnd;
    nid.uID = 1;
    nid.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE | NIF_SHOWTIP;
    nid.uCallbackMessage = WM_TRAY;
    nid.hIcon = icon_from(if on { ICON_ON } else { ICON_STOPPED }, size);
    set_text(&mut nid.szTip, if on { "OnlyWorlds service · Running" } else { "OnlyWorlds service · Stopped" });
    Shell_NotifyIconW(msg, &nid);
    if msg == NIM_ADD {
        nid.Anonymous.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &nid);
    }
    if !nid.hIcon.is_null() {
        DestroyIcon(nid.hIcon);
    }
}

fn shared() -> Option<Arc<Shared>> {
    SHARED.lock().unwrap().clone()
}

static TASKBAR_CREATED: AtomicIsize = AtomicIsize::new(0);

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let Some(sh) = shared() else { return DefWindowProcW(hwnd, msg, wp, lp) };
    if msg as isize == TASKBAR_CREATED.load(Ordering::SeqCst) && msg != 0 {
        notify(hwnd, NIM_ADD, sh.svc.is_on());
        return 0;
    }
    match msg {
        WM_COMMAND => {
            // the menu's choice (TrackPopupMenu sends it here), or the test build's own post of it
            command(&sh, wp & 0xFFFF);
            0
        }
        WM_TRAY => {
            if sh.headless {
                return 0;
            }
            let ev = (lp as u32) & 0xFFFF;
            if ev == WM_LBUTTONUP || ev == WM_RBUTTONUP || ev == WM_CONTEXTMENU || ev == NIN_SELECT || ev == NIN_SELECT + 1 {
                menu(hwnd, &sh);
            }
            0
        }
        WM_STATE => {
            notify(hwnd, NIM_MODIFY, sh.svc.is_on());
            0
        }
        WM_QUIT_TRAY => {
            notify(hwnd, NIM_DELETE, true);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

unsafe fn menu(hwnd: HWND, sh: &Arc<Shared>) {
    let on = sh.svc.is_on();
    let m = CreatePopupMenu();
    let title = wide("OnlyWorlds");
    let status = wide(if on { "Running · this computer only" } else { "Stopped" });
    let stop = wide(if on { "Stop the service" } else { "Start the service" });
    let quit = wide("Quit the service");
    let open_w = wide("Open the window");
    let last = wide("It runs while the window is closed.");
    AppendMenuW(m, MF_STRING | MF_DISABLED, 1, title.as_ptr());
    AppendMenuW(m, MF_STRING | MF_DISABLED, 2, status.as_ptr());
    // job 2's §2j: `Open the window`, after the status line, only where the app's program is beside this one
    if window_exe().is_some() {
        AppendMenuW(m, MF_STRING, ID_OPEN_WINDOW, open_w.as_ptr());
    }
    AppendMenuW(m, MF_STRING, ID_STOP_START, stop.as_ptr());
    AppendMenuW(m, MF_STRING, ID_QUIT, quit.as_ptr());
    AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
    AppendMenuW(m, MF_STRING | MF_DISABLED, 3, last.as_ptr());
    let mut pt = POINT { x: 0, y: 0 };
    GetCursorPos(&mut pt);
    SetForegroundWindow(hwnd);
    // the choice comes to the window's own procedure as WM_COMMAND with its id (`command`)
    TrackPopupMenu(m, TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, std::ptr::null());
    PostMessageW(hwnd, WM_NULL, 0, 0);
    DestroyMenu(m);
}

/// A menu command, on the tray thread (the window's procedure).
fn command(sh: &Arc<Shared>, cmd: usize) {
    let on = sh.svc.is_on();
    match cmd {
        ID_STOP_START if on && sh.headless => {
            crate::logln!("test: the menu's Stop is not taken with no tray (it asks in a dialog)");
        }
        ID_STOP_START if on => {
            let svc = sh.svc.clone();
            std::thread::spawn(move || {
                let text = crate::service::stop_text(&svc.lock());
                if dialog(&text, "", &[(BTN_STOP, "Stop the service"), (BTN_CANCEL, "Cancel")], None) == BTN_STOP {
                    // this dialog's thread is not the runtime's: the call goes through it (O-M1)
                    let _ = svc.on_runtime(|| svc.stop());
                }
            });
        }
        ID_STOP_START => {
            // Start reaches the Node child's start and the worlds' tasks (`tokio::spawn`): it runs on
            // the runtime, never on this window's thread or a bare thread (the owner's runs, O-M1)
            let svc = sh.svc.clone();
            sh.svc.rt.spawn_blocking(move || {
                let _ = svc.start();
            });
        }
        ID_QUIT => {
            sh.svc.on_runtime(|| sh.svc.quit());
        }
        ID_OPEN_WINDOW => open_window(),
        _ => {}
    }
}

/// The app's program file beside this one: `shipped exe` in the shipped build, `test exe` in the test
/// build (the port's `LAUNCH.md`), or None where there is no such file.
fn window_exe() -> Option<std::path::PathBuf> {
    let name = if crate::switches::TEST_BUILD { "OnlyWorlds-test.exe" } else { "OnlyWorlds.exe" };
    let p = crate::paths::own_exe().parent()?.join(name);
    p.is_file().then_some(p)
}

/// `Open the window` (job 2's §2j): starts the app's program with the environment this service was
/// started with, and does nothing more. Off the runtime: a thread of its own, never the runtime's.
fn open_window() {
    std::thread::spawn(|| {
        let Some(exe) = window_exe() else {
            crate::logln!("open the window: no app program beside the service");
            return;
        };
        // only the variables it can read as Unicode: `vars()` would panic on another, and the service
        // is built to abort on a panic (gate 1 of job 2, A-N8)
        let env: Vec<(String, String)> = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?))).collect();
        let cwd = exe.parent().map(std::path::Path::to_path_buf).unwrap_or_default();
        match super::proc::start_detached(&exe, &[], &cwd, &env) {
            Ok(pid) => crate::logln!("open the window: started pid {pid}"),
            Err(e) => crate::logln!("open the window: not started ({e})"),
        }
    });
}

fn tray_thread(sh: Arc<Shared>) {
    unsafe {
        let class = wide("OnlyWorldsServiceTray");
        let hinst = GetModuleHandleW(std::ptr::null());
        let mut wc: WNDCLASSW = std::mem::zeroed();
        wc.lpfnWndProc = Some(wndproc);
        wc.hInstance = hinst;
        wc.lpszClassName = class.as_ptr();
        wc.hIcon = LoadIconW(hinst, 1 as _);
        RegisterClassW(&wc);
        let tc = wide("TaskbarCreated");
        TASKBAR_CREATED.store(RegisterWindowMessageW(tc.as_ptr()) as isize, Ordering::SeqCst);
        let name = wide("OnlyWorlds service");
        let hwnd = CreateWindowExW(0, class.as_ptr(), name.as_ptr(), WS_POPUP, 0, 0, 0, 0, std::ptr::null_mut(), std::ptr::null_mut(), hinst, std::ptr::null());
        if hwnd.is_null() {
            return;
        }
        sh.hwnd.store(hwnd as isize, Ordering::SeqCst);
        notify(hwnd, NIM_ADD, sh.svc.is_on());
        if sh.open_once {
            // the test build's OW_SERVICE_TRAY_OPEN: the press's own command, to this window, once
            crate::logln!("test: the menu's Open the window command posted to the tray window");
            PostMessageW(hwnd, WM_COMMAND, ID_OPEN_WINDOW, 0);
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

/// Shows the questions one at a time, the oldest first (§2j).
fn question_thread(sh: Arc<Shared>) {
    loop {
        let q = {
            let mut queue = sh.queue.lock().unwrap();
            loop {
                if let Some(q) = queue.pop_front() {
                    break q;
                }
                queue = sh.wake.wait(queue).unwrap();
            }
        };
        let mut buttons = vec![(BTN_ALLOW, "Allow".to_string())];
        if let Some(a) = &q.allow_always {
            buttons.push((BTN_ALWAYS, a.clone()));
        }
        buttons.push((BTN_NOT_NOW, "Not now".to_string()));
        let b: Vec<(i32, &str)> = buttons.iter().map(|(i, s)| (*i, s.as_str())).collect();
        let pressed = dialog(&q.main, &q.content, &b, Some(&q.id));
        let answer = match pressed {
            BTN_ALLOW => "allow",
            BTN_ALWAYS => "always",
            // closing it is Not now
            _ => "not_now",
        };
        let svc = sh.svc.clone();
        // the question thread is not the runtime's: the answer goes through it (O-M1)
        svc.on_runtime(|| {
            let mut c = svc.lock();
            let _ = svc.answer(&mut c, &q.id, answer, "person");
        });
    }
}

struct DialogData {
    qid: Option<String>,
}

unsafe extern "system" fn dialog_cb(hwnd: HWND, msg: TASKDIALOG_NOTIFICATIONS, _wp: WPARAM, _lp: LPARAM, data: isize) -> windows_sys::core::HRESULT {
    let d = &*(data as *const DialogData);
    if msg == TDN_CREATED {
        // the title bar shows the program's own icon, the globe (O-N1), not the generic one
        let hinst = GetModuleHandleW(std::ptr::null());
        let small = LoadImageW(hinst, 1 as _, IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED);
        let big = LoadImageW(hinst, 1 as _, IMAGE_ICON, GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_SHARED);
        if !small.is_null() {
            SendMessageW(hwnd, WM_SETICON, ICON_SMALL as usize, small as isize);
        }
        if !big.is_null() {
            SendMessageW(hwnd, WM_SETICON, ICON_BIG as usize, big as isize);
        }
    }
    if let (Some(qid), Some(sh)) = (&d.qid, shared()) {
        if msg == TDN_CREATED {
            sh.open.lock().unwrap().insert(qid.clone(), hwnd as isize);
            sh.svc.on_runtime(|| sh.svc.dialog_shown(qid, true));
        } else if msg == TDN_DESTROYED {
            sh.open.lock().unwrap().remove(qid);
            sh.svc.on_runtime(|| sh.svc.dialog_shown(qid, false));
        }
    }
    S_OK
}

/// A task dialog of the system's own, titled `OnlyWorlds`, with presses of its own words.
/// Returns the press, or the last press's id when it is closed (Esc, the close box).
fn dialog(main: &str, content: &str, buttons: &[(i32, &str)], qid: Option<&str>) -> i32 {
    let title = wide("OnlyWorlds");
    let main_w = wide(main);
    let content_w = wide(content);
    let texts: Vec<Vec<u16>> = buttons.iter().map(|(_, t)| wide(t)).collect();
    let btns: Vec<TASKDIALOG_BUTTON> = buttons.iter().zip(&texts).map(|((id, _), t)| TASKDIALOG_BUTTON { nButtonID: *id, pszButtonText: t.as_ptr() }).collect();
    let data = Box::new(DialogData { qid: qid.map(str::to_string) });
    let mut pressed = 0i32;
    unsafe {
        let mut cfg: TASKDIALOGCONFIG = std::mem::zeroed();
        cfg.cbSize = std::mem::size_of::<TASKDIALOGCONFIG>() as u32;
        cfg.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW;
        cfg.pszWindowTitle = title.as_ptr();
        cfg.pszMainInstruction = main_w.as_ptr();
        if !content.is_empty() {
            cfg.pszContent = content_w.as_ptr();
        }
        cfg.cButtons = btns.len() as u32;
        cfg.pButtons = btns.as_ptr();
        cfg.nDefaultButton = buttons.last().map(|b| b.0).unwrap_or(0);
        cfg.pfCallback = Some(dialog_cb);
        cfg.lpCallbackData = &*data as *const DialogData as isize;
        let hr = TaskDialogIndirect(&cfg, &mut pressed, std::ptr::null_mut(), std::ptr::null_mut());
        if hr != S_OK {
            return buttons.last().map(|b| b.0).unwrap_or(0);
        }
    }
    if pressed == IDCANCEL {
        return buttons.last().map(|b| b.0).unwrap_or(0);
    }
    pressed
}
