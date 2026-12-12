//! P14: a question carries the app's name. The page's `confirm()` and
//! `prompt()` (and an `alert()`, none at the pin) are answered by the shell's
//! own dialogs, titled "OnlyWorlds", never the page's address. WebView2's own
//! script dialogs are switched off for the main window and its
//! `ScriptDialogOpening` event is handled on the window's thread: the dialog is
//! modal there, so the page's call stays synchronous, and it answers as the
//! web's would (`confirm` true only on OK, `prompt` the typed text or `null`).
//! In the test build's hidden start no dialog is shown: it is logged and
//! answered no (the owner's ruling).

use std::cell::RefCell;
use tauri::{Webview, Window};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_SCRIPT_DIALOG_KIND, COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT, COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD,
    COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM, COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT,
};
use webview2_com::ScriptDialogOpeningEventHandler;
use windows_sys::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows_sys::Win32::UI::WindowsAndMessaging as wm;

use crate::words::TITLE;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The page's `confirm()`: OK and Cancel, true only on OK.
pub fn confirm(owner: HWND, message: &str) -> bool {
    if crate::shell::hidden_dialog(TITLE, message, &["OK", "Cancel"]) {
        return false;
    }
    let (t, m) = (wide(TITLE), wide(message));
    unsafe { wm::MessageBoxW(owner, m.as_ptr(), t.as_ptr(), wm::MB_OKCANCEL | wm::MB_ICONQUESTION | wm::MB_DEFBUTTON1) == wm::IDOK }
}

/// The page's `alert()`: OK alone.
pub fn alert(owner: HWND, message: &str) {
    if crate::shell::hidden_dialog(TITLE, message, &["OK"]) {
        return;
    }
    let (t, m) = (wide(TITLE), wide(message));
    unsafe {
        wm::MessageBoxW(owner, m.as_ptr(), t.as_ptr(), wm::MB_OK | wm::MB_ICONINFORMATION);
    }
}

// ---- the page's prompt(): a dialog of its own, made in memory ----

thread_local! {
    static PROMPT_IO: RefCell<(Vec<u16>, Option<String>)> = const { RefCell::new((Vec::new(), None)) };
}

const ID_EDIT: i32 = 100;
const ID_TEXT: i32 = 101;

fn push_str(buf: &mut Vec<u16>, s: &str) {
    buf.extend(s.encode_utf16());
    buf.push(0);
}
fn align4(buf: &mut Vec<u16>) {
    if buf.len() % 2 == 1 {
        buf.push(0);
    }
}
fn push_u32(buf: &mut Vec<u16>, v: u32) {
    buf.push((v & 0xffff) as u16);
    buf.push((v >> 16) as u16);
}

/// One item of a DLGTEMPLATE: its class an atom (0x80 button, 0x81 edit, 0x82 static).
#[allow(clippy::too_many_arguments)]
fn push_item(buf: &mut Vec<u16>, style: u32, x: i16, y: i16, cx: i16, cy: i16, id: i32, class_atom: u16, text: &str) {
    align4(buf);
    push_u32(buf, style | wm::WS_CHILD | wm::WS_VISIBLE);
    push_u32(buf, 0);
    for v in [x, y, cx, cy] {
        buf.push(v as u16);
    }
    buf.push(id as u16);
    buf.push(0xffff);
    buf.push(class_atom);
    push_str(buf, text);
    buf.push(0); // no creation data
}

unsafe extern "system" fn prompt_proc(dlg: HWND, msg: u32, wparam: WPARAM, _lparam: LPARAM) -> isize {
    match msg {
        wm::WM_INITDIALOG => {
            PROMPT_IO.with(|io| {
                let io = io.borrow();
                wm::SetDlgItemTextW(dlg, ID_EDIT, io.0.as_ptr());
            });
            let edit = wm::GetDlgItem(dlg, ID_EDIT);
            wm::SendMessageW(edit, 0x00B1 /* EM_SETSEL */, 0, -1);
            windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(edit);
            0
        }
        wm::WM_COMMAND => {
            let id = (wparam & 0xffff) as i32;
            if id == wm::IDOK {
                let mut buf = vec![0u16; 32768];
                let n = wm::GetDlgItemTextW(dlg, ID_EDIT, buf.as_mut_ptr(), buf.len() as i32);
                let text = String::from_utf16_lossy(&buf[..n as usize]);
                PROMPT_IO.with(|io| io.borrow_mut().1 = Some(text));
                wm::EndDialog(dlg, 1);
                1
            } else if id == wm::IDCANCEL {
                PROMPT_IO.with(|io| io.borrow_mut().1 = None);
                wm::EndDialog(dlg, 0);
                1
            } else {
                0
            }
        }
        _ => 0,
    }
}

/// The page's `prompt()`: the message, a text field holding the default, OK and Cancel.
/// The typed text on OK, `None` (the page's `null`) on Cancel or a close.
pub fn prompt(owner: HWND, message: &str, default: &str) -> Option<String> {
    if crate::shell::hidden_dialog(TITLE, message, &["OK", "Cancel"]) {
        return None;
    }
    let lines = message.lines().count().max(1) as i16 + (message.chars().count() / 60) as i16;
    let text_h = 10 * lines.min(12);
    let (w, pad) = (260i16, 7i16);
    let edit_y = pad + text_h + 4;
    let btn_y = edit_y + 14 + 8;
    let h = btn_y + 14 + pad;
    let mut buf: Vec<u16> = Vec::new();
    let style = wm::DS_MODALFRAME as u32 | wm::DS_SETFONT as u32 | wm::DS_CENTER as u32 | wm::WS_POPUP | wm::WS_CAPTION | wm::WS_SYSMENU;
    push_u32(&mut buf, style);
    push_u32(&mut buf, 0);
    buf.push(4); // items
    for v in [0i16, 0, w, h] {
        buf.push(v as u16);
    }
    buf.push(0); // no menu
    buf.push(0); // the default class
    push_str(&mut buf, TITLE);
    buf.push(9); // font size
    push_str(&mut buf, "Segoe UI");
    push_item(&mut buf, 0 /* SS_LEFT */, pad, pad, w - 2 * pad, text_h, ID_TEXT, 0x82, message);
    push_item(&mut buf, wm::WS_BORDER | wm::WS_TABSTOP | 0x0080 /* ES_AUTOHSCROLL */, pad, edit_y, w - 2 * pad, 14, ID_EDIT, 0x81, "");
    push_item(&mut buf, wm::WS_TABSTOP | 0x0001 /* BS_DEFPUSHBUTTON */, w - pad - 2 * 50 - 4, btn_y, 50, 14, wm::IDOK, 0x80, "OK");
    push_item(&mut buf, wm::WS_TABSTOP, w - pad - 50, btn_y, 50, 14, wm::IDCANCEL, 0x80, "Cancel");
    PROMPT_IO.with(|io| *io.borrow_mut() = (wide(default), None));
    let r = unsafe { wm::DialogBoxIndirectParamW(std::ptr::null_mut(), buf.as_ptr() as *const wm::DLGTEMPLATE, owner, Some(prompt_proc), 0) };
    let out = PROMPT_IO.with(|io| io.borrow_mut().1.take());
    if r == 1 { out } else { None }
}

/// Switch off WebView2's own script dialogs in the `atlas` view and answer them with the shell's,
/// parented to the window that holds it.
pub fn install(window: &Window, atlas: &Webview) {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let parent = window.clone();
    let _ = atlas.with_webview(move |pv| unsafe {
        let Ok(core) = pv.controller().CoreWebView2() else { return };
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetAreDefaultScriptDialogsEnabled(false);
        }
        let mut token = 0i64;
        let handler = ScriptDialogOpeningEventHandler::create(Box::new(move |_wv, args| {
            let Some(args) = args else { return Ok(()) };
            let owner = owner as HWND;
            let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
            args.Kind(&mut kind)?;
            let mut m = windows_core::PWSTR::null();
            args.Message(&mut m)?;
            let message = webview2_com::take_pwstr(m);
            if kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM {
                if confirm(owner, &message) {
                    args.Accept()?;
                }
            } else if kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT {
                let mut d = windows_core::PWSTR::null();
                args.DefaultText(&mut d)?;
                let default = webview2_com::take_pwstr(d);
                if let Some(text) = prompt(owner, &message, &default) {
                    args.SetResultText(&windows_core::HSTRING::from(text))?;
                    args.Accept()?;
                }
            } else if kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT {
                alert(owner, &message);
                args.Accept()?;
            } else if kind == COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD {
                // a reload while a world lands: Chrome's words, the app's title
                let leave = crate::shell::ask_in(Some(&parent), crate::words::LANDING_RELOAD, crate::words::LANDING_RELOAD_YES, crate::words::CANCEL);
                if leave {
                    args.Accept()?;
                }
            }
            Ok(())
        }));
        let _ = core.add_ScriptDialogOpening(&handler, &mut token);
    });
}

// ---- P19's offer: a task dialog with two named buttons, which the test build can press itself ----

thread_local! {
    static PRESS_AT: RefCell<Option<(i32, u32)>> = const { RefCell::new(None) };
}

const ID_YES: i32 = 1001;
const ID_NO: i32 = 1002;

unsafe extern "system" fn choose_proc(hwnd: HWND, msg: i32, wparam: WPARAM, _lparam: LPARAM, _data: isize) -> windows_sys::core::HRESULT {
    use windows_sys::Win32::UI::Controls::{TDM_CLICK_BUTTON, TDN_CREATED, TDN_TIMER};
    if msg == TDN_CREATED {
        // the title bar shows the program's own icon, the globe, as the service's dialogs do (the first update read, 2026-12-10)
        for (which, small) in [(wm::ICON_SMALL, true), (wm::ICON_BIG, false)] {
            let icon = app_icon(small);
            if !icon.is_null() {
                wm::SendMessageW(hwnd, wm::WM_SETICON, which as WPARAM, icon as LPARAM);
            }
        }
    }
    if msg == TDN_TIMER {
        if let Some((id, ms)) = PRESS_AT.with(|p| *p.borrow()) {
            if wparam as u32 >= ms {
                PRESS_AT.with(|p| *p.borrow_mut() = None);
                wm::SendMessageW(hwnd, TDM_CLICK_BUTTON as u32, id as WPARAM, 0);
            }
        }
    }
    0
}

/// A question with two named buttons, titled "OnlyWorlds", parented to the main window. `press`:
/// the test build's own answer (`true` for yes) after so many ms. True only on yes.
pub fn choose(app: &tauri::AppHandle, text: &str, yes: &str, no: &str, press: Option<(bool, u32)>) -> bool {
    if crate::shell::hidden_dialog(TITLE, text, &[yes, no]) {
        return false;
    }
    show_choice(app, text, yes, no, press)
}

/// The flags of every task dialog `choose` shows (today one: the update's offer). With
/// `TDF_ALLOW_DIALOG_CANCELLATION` the dialog has its system menu, so its title bar draws the
/// program's icon (the globe, set at `TDN_CREATED`) and has an X; Escape, the X and Alt+F4 then end
/// it with `IDCANCEL`, which `chose_yes` reads as no: the offer's Later, its safe answer.
const CHOICE_FLAGS: i32 = windows_sys::Win32::UI::Controls::TDF_POSITION_RELATIVE_TO_WINDOW
    | windows_sys::Win32::UI::Controls::TDF_CALLBACK_TIMER
    | windows_sys::Win32::UI::Controls::TDF_ALLOW_DIALOG_CANCELLATION;

/// Yes only for the yes button itself: a cancel (Escape, the X, Alt+F4), the no button and a dialog
/// that failed to show are all no.
fn chose_yes(hr: i32, pressed: i32) -> bool {
    hr == 0 && pressed == ID_YES
}

fn show_choice(app: &tauri::AppHandle, text: &str, yes: &str, no: &str, press: Option<(bool, u32)>) -> bool {
    use tauri::Manager;
    use windows_sys::Win32::UI::Controls::{TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOG_BUTTON};
    let owner = app.get_window(crate::shell::WINDOW).and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize).unwrap_or(0) as HWND;
    let (t, m, y, n) = (wide(TITLE), wide(text), wide(yes), wide(no));
    let buttons = [TASKDIALOG_BUTTON { nButtonID: ID_YES, pszButtonText: y.as_ptr() }, TASKDIALOG_BUTTON { nButtonID: ID_NO, pszButtonText: n.as_ptr() }];
    PRESS_AT.with(|p| *p.borrow_mut() = press.map(|(yes, ms)| (if yes { ID_YES } else { ID_NO }, ms)));
    let mut cfg: TASKDIALOGCONFIG = unsafe { std::mem::zeroed() };
    cfg.cbSize = std::mem::size_of::<TASKDIALOGCONFIG>() as u32;
    cfg.hwndParent = owner;
    cfg.dwFlags = CHOICE_FLAGS;
    cfg.pszWindowTitle = t.as_ptr();
    cfg.pszContent = m.as_ptr();
    cfg.cButtons = 2;
    cfg.pButtons = buttons.as_ptr();
    cfg.nDefaultButton = ID_NO;
    cfg.pfCallback = Some(choose_proc);
    let mut pressed = 0i32;
    let hr = unsafe { TaskDialogIndirect(&cfg, &mut pressed, std::ptr::null_mut(), std::ptr::null_mut()) };
    PRESS_AT.with(|p| *p.borrow_mut() = None);
    chose_yes(hr, pressed)
}

/// The test build: the update's offer shown as it is shown on an install, with no feed and no
/// update, even in the hidden start (`OW_DESKTOP_TEST_OFFER=<version>`): the suite reads its title
/// bar and answers it by Escape. Its answer goes to update.log, and Restart starts the update's
/// close gate as the real offer's does (a refused one counts as Later), with nothing to install.
#[cfg(feature = "test-build")]
pub fn test_offer(app: &tauri::AppHandle) {
    let Some(version) = crate::shell::test_env("OW_DESKTOP_TEST_OFFER") else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let text = crate::words::update_offer(&version);
        let restart = show_choice(&app, &text, crate::words::UPDATE_RESTART, crate::words::UPDATE_LATER, None);
        crate::update::log(if restart { "test offer: restart" } else { "test offer: later" });
        if restart && !crate::shell::start_gate(&app, "update") {
            crate::update::later_at_close();
        }
    });
}

/// The program's own icon at the system's small or large size: tauri-build embeds it at
/// `tauri_utils::platform::WINDOWS_APP_ICON_RESOURCE_ID`, 32512. Shared, so never destroyed.
fn app_icon(small: bool) -> wm::HICON {
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    let (cx, cy) = if small { (wm::SM_CXSMICON, wm::SM_CYSMICON) } else { (wm::SM_CXICON, wm::SM_CYICON) };
    unsafe {
        let hinst = GetModuleHandleW(std::ptr::null());
        wm::LoadImageW(hinst, 32512 as _, wm::IMAGE_ICON, wm::GetSystemMetrics(cx), wm::GetSystemMetrics(cy), wm::LR_SHARED)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_globe_is_in_the_program() {
        assert!(!super::app_icon(true).is_null() && !super::app_icon(false).is_null());
    }

    #[test]
    fn the_offer_can_be_cancelled_and_a_cancel_is_later() {
        use windows_sys::Win32::UI::Controls::TDF_ALLOW_DIALOG_CANCELLATION;
        use windows_sys::Win32::UI::WindowsAndMessaging::{IDCANCEL, IDOK};
        assert_ne!(super::CHOICE_FLAGS & TDF_ALLOW_DIALOG_CANCELLATION, 0);
        assert!(super::chose_yes(0, super::ID_YES));
        // Escape, the X and Alt+F4 end the dialog with IDCANCEL: Later, as the no button is
        for pressed in [IDCANCEL, super::ID_NO, IDOK, 0] {
            assert!(!super::chose_yes(0, pressed), "{pressed}");
        }
        // a dialog that did not show is no
        assert!(!super::chose_yes(-1, super::ID_YES));
    }
}
