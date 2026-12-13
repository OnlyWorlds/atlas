//! macOS: the app's own menu, so Quit goes through the close gate. Tauri's default menu quits with
//! `terminate:`, which tao answers in `applicationWillTerminate` (it has no
//! `applicationShouldTerminate:`), so the app ended with no gate and staged writes were lost. Here
//! Quit (Cmd+Q) asks the main window to close, and that close runs the gate as a click on the
//! window's close button does (`main.rs`, `CloseRequested`; `shell::start_gate`).
//!
//! Every other quit sends `terminate:` straight to the application: the Dock's Quit, Cmd+Tab then Q,
//! a log-out, restart or shut-down, AppleScript's `quit` and Activity Monitor's Quit. tao's
//! application delegate has no `applicationShouldTerminate:`, so `terminate:` ended the app with no
//! gate. The method is added to tao's delegate class at run time (`class_addMethod`, as the script
//! panels are added to wry's): it answers Later and runs the gate, whose outcome replies (SHOULD-2):
//! yes, and AppKit ends the app; no, when the person keeps unsaved work, and the app stays (a
//! log-out is then stopped, and macOS says the app interrupted it). The gate's own exit, when no
//! `terminate:` waits, goes through tao's `stop:`, never `terminate:`, so it does not come back here.
//! A gate that let the window close holds `running` until the app has ended (an update put off with
//! Later installs in that time, `install_on_close`), so a `terminate:` then is answered Cancel and
//! the app ends by itself right after.
//!
//! The menu: the app menu (About, Services, Hide, Hide Others, Show All, Quit), Edit (Undo, Redo,
//! Cut, Copy, Paste, Select All, so the text keys keep working in both views) and Window (Minimize,
//! Zoom, Close Window; a Close Window of the main window runs the gate too).

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager};

/// The Quit item's id.
pub const QUIT: &str = "ow-quit";

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let info = app.package_info();
    let name = info.name.clone();
    let about = AboutMetadata { name: Some(name.clone()), version: Some(info.version.to_string()), ..Default::default() };
    let quit = MenuItem::with_id(app, QUIT, format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let menu = Menu::with_items(app, &[&app_menu, &edit, &window])?;
    app.set_menu(menu)?;
    let _ = window.set_as_windows_menu_for_nsapp();
    app.on_menu_event(|app, event| {
        if event.id().as_ref() == QUIT {
            quit_through_gate(app);
        }
    });
    let _ = APP.set(app.clone());
    let added = add_should_terminate();
    test_log(&format!("should-terminate added={added:?}"));
    #[cfg(feature = "test-build")]
    test_quit_key(app);
    #[cfg(feature = "test-build")]
    test_terminate(app);
    Ok(())
}

/// macOS: a Rust panic ends the process, as under the release profile's `panic = "abort"`. The
/// macOS run file is built to unwind (`build.mjs`, `buildRunFile`) only so that wry's catch of an
/// Objective-C exception (WebKit's, on a request the page dropped) can work; a Rust panic must
/// still never unwind: not through a thread that dies with the gate's state set, nor out of the
/// `C-unwind` methods added here and in `panels_mac.rs` into AppKit or WebKit. So the hook prints
/// the panic as the default hook does, then aborts. Installed first thing at the start.
pub fn abort_on_panic() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default(info);
        std::process::abort();
    }));
}

/// The app, for `applicationShouldTerminate:` (a C function, with no state of its own).
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// NSApplicationTerminateReply's three answers.
const TERMINATE_CANCEL: usize = 0;
const TERMINATE_NOW: usize = 1;
const TERMINATE_LATER: usize = 2;

/// A `terminate:` answered Later, waiting for `reply_terminate` (SHOULD-2).
static LATER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRunLoopGetMain() -> *mut std::ffi::c_void;
    fn CFRunLoopPerformBlock(rl: *mut std::ffi::c_void, mode: *const std::ffi::c_void, block: *mut block2::Block<dyn Fn()>);
    fn CFRunLoopWakeUp(rl: *mut std::ffi::c_void);
    static kCFRunLoopCommonModes: *const std::ffi::c_void;
}

/// `work` on the main thread's run loop, in the common modes: it runs while AppKit waits for a
/// `terminate:` answered Later (its modal panel mode is one of them) and inside a modal alert, from
/// wherever that wait began. Neither the main queue (a serial queue, busy for as long as a block of
/// its own is inside the wait: rfd runs its alert from one) nor tao's own events (held while tao's
/// handler is inside the wait) can promise that; the run loop's own blocks can.
fn on_main_loop<F: FnOnce() + Send + 'static>(work: F) {
    let work = std::sync::Mutex::new(Some(work));
    let block = block2::RcBlock::new(move || {
        if let Some(w) = work.lock().ok().and_then(|mut w| w.take()) {
            // an Objective-C exception out of the work (the gate's start, the reply) stops here
            let _ = guarded("a block of the run loop", w);
        }
    });
    // SAFETY: the main run loop is valid for the process's life; CFRunLoopPerformBlock copies the
    // block (Block_copy), so ours may go when this returns
    unsafe {
        let rl = CFRunLoopGetMain();
        CFRunLoopPerformBlock(rl, kCFRunLoopCommonModes, block2::RcBlock::as_ptr(&block));
        CFRunLoopWakeUp(rl);
    }
}

/// `applicationShouldTerminate:`: a quit that reached the application (`terminate:`) goes through
/// the gate. Before the gate let the window close: Later, and the gate starts; AppKit waits, its
/// run loop in the modal panel mode, until the gate's outcome replies (`reply_terminate`): yes once
/// the page's writes have landed or the person chose to lose them, and the app ends; no when the
/// person keeps the work, and the app stays. So a log-out with nothing unsaved goes on without a
/// word, and one the app had to stop is stopped only for unsaved work. While a gate runs, and from
/// a gate that let the window close until the app has ended (it holds `running` through
/// `install_on_close` and the exit, `shell::answer`): Cancel, and nothing starts.
///
/// The gate starts from the run loop (`on_main_loop`), after this returns Later: AppKit's wait is
/// entered first, and an outcome that comes at once (a gate whose question is answered inline)
/// still replies to it. While AppKit waits, the run loop's common modes keep turning: tao's own
/// main-thread tasks ran in the wait on the runner (`port-run`, `menu.log`), and the page's flush,
/// the shell's question and the reply are proven there end to end.
///
/// An Objective-C exception inside is caught here (NIT-C): the quit is answered Cancel, and a wait
/// this call opened is closed.
unsafe extern "C-unwind" fn should_terminate(_this: *mut objc2::runtime::AnyObject, _cmd: objc2::runtime::Sel, _sender: *mut objc2::runtime::AnyObject) -> usize {
    let opened = std::cell::Cell::new(false);
    match guarded("applicationShouldTerminate:", || should_terminate_inner(&opened)) {
        Some(r) => r,
        None => {
            if opened.get() {
                LATER.store(false, std::sync::atomic::Ordering::SeqCst);
            }
            TERMINATE_CANCEL
        }
    }
}

fn should_terminate_inner(opened: &std::cell::Cell<bool>) -> usize {
    use std::sync::atomic::Ordering;
    let Some(app) = APP.get() else { return TERMINATE_NOW };
    let gate = app.state::<crate::shell::Gate>();
    // a gate runs, or one let the window close and the app is ending (an update put off with Later
    // may be installing, `install_on_close`): Cancel, start nothing; the app ends by itself after
    if gate.running.load(Ordering::SeqCst) {
        test_log("should-terminate: cancel, a gate or an install is under way");
        return TERMINATE_CANCEL;
    }
    // not reached off Windows: a gate that sets `allowed` holds `running` from before it until the
    // app has ended (`shell::answer`, NIT-2). Kept as the right answer should that ever change: the
    // gate passed and nothing installs, so the app may end at once.
    if gate.allowed.load(Ordering::SeqCst) {
        test_log("should-terminate: now (the gate let the window close)");
        return TERMINATE_NOW;
    }
    // one wait at a time: a second `terminate:` while AppKit waits for the first is cancelled
    if LATER.swap(true, Ordering::SeqCst) {
        test_log("should-terminate: cancel, a quit already waits for the gate");
        return TERMINATE_CANCEL;
    }
    opened.set(true);
    test_log("should-terminate: later, through the gate");
    #[cfg(feature = "test-build")]
    test_ping_during_wait(app);
    let app = app.clone();
    on_main_loop(move || {
        // a gate (or an install) that started since has the window: this quit is answered no, and
        // that gate does what it does (it never replies to this quit: only the gate started here
        // does, NIT-A)
        if !crate::shell::start_terminate_gate(&app) {
            test_log("should-terminate: a gate was already running");
            reply_terminate(false);
        }
    });
    TERMINATE_LATER
}

/// The gate's outcome, given to a `terminate:` that waits (answered Later): `quit` yes, and AppKit
/// ends the app (`applicationWillTerminate:`, tao's end of the loop, the app's own exit); no, and
/// the app stays. Replied from the run loop (`on_main_loop`), which turns while AppKit waits. False when no
/// `terminate:` waits (a close of the window's own, or the menu's Quit): the caller ends the app
/// itself, or keeps it.
///
/// The wait is taken (`LATER` cleared) in the block that replies, on the main thread, as
/// `should_terminate` reads it there (NIT-B): a `terminate:` that comes between the gate's answer
/// and the reply finds the first still waiting and is answered Cancel, never this gate's no. Only
/// the gate a `terminate:` started replies (`shell::answer`), so the wait is still open when the
/// block runs; were it not, a yes still ends the app.
pub fn reply_terminate(quit: bool) -> bool {
    if !LATER.load(std::sync::atomic::Ordering::SeqCst) {
        return false;
    }
    on_main_loop(move || {
        use objc2::MainThreadMarker;
        use objc2_app_kit::NSApplication;
        if !LATER.swap(false, std::sync::atomic::Ordering::SeqCst) {
            test_log("reply: no quit waits any more");
            if quit {
                if let Some(app) = APP.get() {
                    app.exit(0);
                }
            }
            return;
        }
        test_log(if quit { "reply: yes, the app quits" } else { "reply: no, the app stays" });
        if let Some(mtm) = MainThreadMarker::new() {
            NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(quit);
        }
    });
    true
}

/// The close gate's question (`shell::answer`), asked inside `guarded` on the main thread, where
/// its modal runs: rfd runs the alert there, dispatched from any other thread, so a catch on the
/// asking thread would never see an exception the modal raised. Asked from another thread (the
/// page's answer, the ceiling), the question goes to the run loop (`on_main_loop`, which turns in
/// AppKit's wait for a `terminate:` too) and the asking thread waits for it. An exception ends the
/// question as "keep the window open" (false), and `answer` goes on: it lets `running` go and
/// replies no to a `terminate:` that waits. An exception thrown inside the question's modal, with
/// its sheet up (rfd begins the sheet, then runs `runModal`), leaves `runModal` and reaches this
/// catch, and no sheet is left attached to the window after it: read on the macOS runner (the
/// small run `terminate-modal-raise`, an `NSException` raised by the run loop in the modal panel's
/// mode: "exception caught in the gate's question", "sheet after the exception: none attached",
/// the reply no, and the next quit through the gate with a yes).
pub fn ask_guarded(app: &AppHandle, text: &str, yes: &str, no: &str) -> bool {
    if objc2::MainThreadMarker::new().is_some() {
        let got = guarded("the gate's question", || crate::shell::ask(app, text, yes, no));
        #[cfg(feature = "test-build")]
        if got.is_none() {
            test_log_sheet(app, "after the exception");
        }
        return got.unwrap_or(false);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let (app, text, yes, no) = (app.clone(), text.to_owned(), yes.to_owned(), no.to_owned());
    on_main_loop(move || {
        let got = guarded("the gate's question", || crate::shell::ask(&app, &text, &yes, &no));
        #[cfg(feature = "test-build")]
        if got.is_none() {
            test_log_sheet(&app, "after the exception");
        }
        let _ = tx.send(got.unwrap_or(false));
    });
    // a block that never answered (it was dropped) keeps the work too
    rx.recv().unwrap_or(false)
}

/// The test build: `OW_DESKTOP_TEST_ASK_RAISES=1` throws one Objective-C exception inside the gate's
/// question, where its modal would run (`shell::ask_in`, on the main thread), after `answer` has
/// marked the gate answered.
#[cfg(feature = "test-build")]
pub fn test_raise_in_ask_once() {
    static RAISED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if std::env::var("OW_DESKTOP_TEST_ASK_RAISES").ok().as_deref() != Some("1") || RAISED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    test_log("the gate's question throws an exception (the test build)");
    throw_exception("OWTestAskRaises");
}

/// The test build: `OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL=1` throws one Objective-C exception from
/// inside the gate's question once it shows: an `NSException` sent `raise` by the run loop in the
/// modal panel's mode a second after the question starts, so it is thrown inside `runModal`, with
/// the sheet up (SHOULD-4).
#[cfg(feature = "test-build")]
pub fn test_raise_in_modal_once() {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSArray, NSString};
    static RAISED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if std::env::var("OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL").ok().as_deref() != Some("1") || RAISED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let name = NSString::from_str("OWTestModalRaises");
    let reason = NSString::from_str("thrown on purpose inside the modal");
    let e: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSException), exceptionWithName: &*name, reason: &*reason, userInfo: Option::<&AnyObject>::None] };
    let Some(e) = e else { return };
    let modes = NSArray::from_retained_slice(&[NSString::from_str("NSModalPanelRunLoopMode")]);
    // a look 0.9 s in, in the same mode: the sheet up and the modal running, just before the throw
    if let Some(app) = APP.get() {
        let app = app.clone();
        let look = block2::RcBlock::new(move |_timer: *mut AnyObject| test_log_sheet(&app, "before the throw"));
        let timer: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSTimer), timerWithTimeInterval: 0.9f64, repeats: false, block: &*look] };
        if let Some(timer) = timer {
            let run_loop: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSRunLoop), currentRunLoop] };
            if let Some(run_loop) = run_loop {
                let mode = NSString::from_str("NSModalPanelRunLoopMode");
                unsafe {
                    let _: () = msg_send![&*run_loop, addTimer: &*timer, forMode: &*mode];
                }
            }
        }
    }
    test_log("the gate's question will throw inside its modal (the test build)");
    // SAFETY: `raise` takes no argument; the run loop keeps the exception until it fires
    unsafe {
        let _: () = msg_send![&*e, performSelector: sel!(raise), withObject: Option::<&AnyObject>::None, afterDelay: 1.0f64, inModes: &*modes];
    }
}

/// The test build: whether the main window carries a sheet (and whether it shows), whether AppKit
/// still runs a modal session (`NSApp.modalWindow`), and how many windows besides the main one
/// show, written to `menu.log` with `when` (read before and after an exception in the gate's
/// question, SHOULD-4): a modal session left open after the exception would leave the window deaf
/// to every real click.
#[cfg(feature = "test-build")]
pub fn test_log_sheet(app: &AppHandle, when: &str) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSWindow};
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(w) = app.get_window(crate::shell::WINDOW) else { return };
    let Ok(ns) = w.ns_window() else { return };
    // SAFETY: tauri's own NSWindow for this window, alive while the window is (on the main thread)
    let Some(w) = (unsafe { (ns as *const NSWindow).as_ref() }) else { return };
    match w.attachedSheet() {
        Some(s) => test_log(&format!("sheet {when}: attached, visible {}", s.isVisible())),
        None => test_log(&format!("sheet {when}: none attached")),
    }
    let ns_app = NSApplication::sharedApplication(mtm);
    // (`unsafe` in case the binding marks either getter so; both only read AppKit's state)
    #[allow(unused_unsafe)]
    let modal = unsafe { ns_app.modalWindow() }.is_some();
    test_log(&format!("modal window {when}: {}", if modal { "running" } else { "none" }));
    #[allow(unused_unsafe)]
    let windows = unsafe { ns_app.windows() };
    let others = windows.iter().filter(|x| x.isVisible() && !std::ptr::eq(objc2::rc::Retained::as_ptr(x), w as *const NSWindow)).count();
    test_log(&format!("other windows showing {when}: {others}"));
}

/// `work`, with an Objective-C exception out of it caught here and not passed on into AppKit or
/// WebKit (NIT-C): the macOS run file unwinds (`build.mjs`), so an exception that escapes wry's own
/// catches would otherwise unwind through the shell's `C-unwind` methods and run-loop blocks. A
/// caught exception is written to stderr and counts as the gate failing: a gate not yet answered
/// gets its ceiling again (`shell::gate_after_exception`); one already answered is inside its
/// question, which `ask_guarded` catches on the main thread and `answer` then finishes. `None`
/// tells the caller to give its own safe answer. Out of reach: an exception on a thread none of
/// these run on (one WebKit raises on its own threads ends the app, as it would without the shell).
pub fn guarded<R>(what: &str, work: impl FnOnce() -> R) -> Option<R> {
    match objc2::exception::catch(std::panic::AssertUnwindSafe(work)) {
        Ok(r) => Some(r),
        Err(e) => {
            let reason = e.map(|e| format!("{e:?}")).unwrap_or_else(|| "nil".into());
            eprintln!("an Objective-C exception in {what} was caught: {reason}");
            test_log(&format!("exception caught in {what}"));
            #[cfg(test)]
            CAUGHT.with(|c| c.set(c.get() + 1));
            if let Some(app) = APP.get() {
                if crate::shell::gate_after_exception(app) {
                    test_log("the gate's ceiling started again after the exception");
                }
            }
            None
        }
    }
}

#[cfg(test)]
thread_local! {
    /// The tests: how many exceptions `guarded` caught on this thread.
    pub static CAUGHT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The test build: `OW_DESKTOP_TEST_GATE_RAISES=1` throws one Objective-C exception from the gate's
/// start, after it holds `running` and before the page is asked (`shell::start_gate_for`).
#[cfg(feature = "test-build")]
pub fn test_raise_once() {
    static RAISED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if std::env::var("OW_DESKTOP_TEST_GATE_RAISES").ok().as_deref() != Some("1") || RAISED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    test_log("the gate's start throws an exception (the test build)");
    throw_exception("OWTestGateRaises");
}

/// An `NSException` thrown (the test build's and the tests' stand-in for WebKit's).
#[cfg(any(feature = "test-build", test))]
pub fn throw_exception(name: &str) {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;
    let name = NSString::from_str(name);
    let reason = NSString::from_str("thrown on purpose");
    let e: Option<Retained<objc2::exception::Exception>> = unsafe { msg_send![class!(NSException), exceptionWithName: &*name, reason: &*reason, userInfo: Option::<&AnyObject>::None] };
    if let Some(e) = e {
        objc2::exception::throw(e);
    }
}

/// The test build: whether tao's own main-thread tasks (`run_on_main_thread`, as an update's hide
/// uses) run while AppKit waits for the gate, written to `menu.log`. Sent from a thread of its own:
/// from the main thread tauri would run it at once, inline.
#[cfg(feature = "test-build")]
fn test_ping_during_wait(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = app.run_on_main_thread(|| {
            let waiting = LATER.load(std::sync::atomic::Ordering::SeqCst);
            test_log(&format!("tao: a main-thread task ran (a quit waiting: {waiting})"));
        });
    });
}

/// Adds `applicationShouldTerminate:` to the class of the application's delegate (tao's) where it
/// lacks one. Some(true): added; Some(false): the class has one already (never replaced); None: no
/// delegate yet.
fn add_should_terminate() -> Option<bool> {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{msg_send, sel, MainThreadMarker};
    use objc2_app_kit::NSApplication;
    let mtm = MainThreadMarker::new()?;
    let nsapp = NSApplication::sharedApplication(mtm);
    let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![&*nsapp, delegate] };
    let cls = delegate?.class() as *const objc2::runtime::AnyClass as *mut objc2::runtime::AnyClass;
    type ShouldFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize;
    // SAFETY: the function has the signature the type encoding names (an NSUInteger; self, _cmd,
    // the application)
    let imp = unsafe { std::mem::transmute::<ShouldFn, Imp>(should_terminate as ShouldFn) };
    Some(unsafe { objc2::ffi::class_addMethod(cls, sel!(applicationShouldTerminate:), imp, c"Q@:@".as_ptr()) }.as_bool())
}

/// The test build writes how a quit went to `menu.log` (nothing before the boot is read: the unit
/// tests reach `guarded`, which logs, with no app).
fn test_log(_line: &str) {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        let Some(b) = crate::shell::booted() else { return };
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(b.data_dir.join("menu.log")) {
            let _ = writeln!(f, "{_line}");
        }
    }
}

/// The test build: `terminate:` sent to the application so many ms after the start
/// (`OW_DESKTOP_TEST_TERMINATE_MS`), as the Dock's Quit, a log-out or AppleScript's `quit` sends it:
/// from a block of the run loop, outside tao's own handler and outside the main queue, as AppKit
/// hands an Apple event over (the first port run sent it from a main-queue block: the queue, serial,
/// then ran nothing else for as long as AppKit waited).
///
/// With `OW_DESKTOP_TEST_UNSAVED=1` the page holds an unsaved change first (the port run's page
/// reads `window.__owPortRunUnsaved` and its flush fails), and the shell's question that follows,
/// shown as a sheet on the window, is pressed "Keep the window open" (its second button), as a
/// person keeping the work would: the reply is no and the app stays. Then, at
/// `OW_DESKTOP_TEST_TERMINATE_AGAIN_MS`, the change is let go and `terminate:` sent again. With
/// `OW_DESKTOP_TEST_ASK_RAISES=1` as well, the question throws before it shows, and nothing is pressed.
#[cfg(feature = "test-build")]
fn test_terminate(app: &AppHandle) {
    let ms = |name: &str| std::env::var(name).ok().and_then(|v| v.trim().parse::<u64>().ok());
    let Some(first) = ms("OW_DESKTOP_TEST_TERMINATE_MS") else { return };
    let again = ms("OW_DESKTOP_TEST_TERMINATE_AGAIN_MS");
    let unsaved = std::env::var("OW_DESKTOP_TEST_UNSAVED").ok().as_deref() == Some("1");
    // the question throws before it shows (S1): there is no sheet to press
    let ask_raises = std::env::var("OW_DESKTOP_TEST_ASK_RAISES").ok().as_deref() == Some("1");
    // the question throws once it shows (SHOULD-4): nothing is pressed at once; 8 s after the quit,
    // a sheet still attached is pressed keep (and the press says so)
    let modal_raises = std::env::var("OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL").ok().as_deref() == Some("1");
    // a gate cut short by an exception ends in its ceiling's question, which is pressed keep too
    let raises = std::env::var("OW_DESKTOP_TEST_GATE_RAISES").ok().as_deref() == Some("1");
    let app = app.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let wait_until = |at: u64| {
            let at = std::time::Duration::from_millis(at);
            if let Some(left) = at.checked_sub(started.elapsed()) {
                std::thread::sleep(left);
            }
        };
        if unsaved {
            wait_until(first.saturating_sub(1000));
            test_unsaved(&app, true);
            if modal_raises {
                let (app, at) = (app.clone(), first + 8000);
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(at.saturating_sub(started.elapsed().as_millis() as u64)));
                    test_press_keep(&app);
                });
            } else if !ask_raises {
                test_press_keep(&app);
            }
        } else if raises {
            test_press_keep(&app);
        }
        wait_until(first);
        send_terminate();
        if let Some(again) = again {
            wait_until(again.saturating_sub(1000));
            test_unsaved(&app, false);
            wait_until(again);
            send_terminate();
        }
    });
}

/// `terminate:` from the run loop (the test build).
#[cfg(feature = "test-build")]
fn send_terminate() {
    on_main_loop(|| {
        use objc2::MainThreadMarker;
        use objc2_app_kit::NSApplication;
        let Some(mtm) = MainThreadMarker::new() else { return };
        test_log("terminate: sent");
        NSApplication::sharedApplication(mtm).terminate(None);
    });
}

/// The test build: the port run's page holds an unsaved change, or lets it go.
#[cfg(feature = "test-build")]
fn test_unsaved(app: &AppHandle, held: bool) {
    if let Some(v) = app.get_webview(crate::panel::ATLAS) {
        let _ = v.eval(format!("window.__owPortRunUnsaved = {held}"));
    }
    test_log(&format!("unsaved change held: {held}"));
}

/// The test build: the shell's next question, a sheet on the main window, pressed on its second
/// button ("Keep the window open") once it shows, through the sheet's own end (as a click would).
#[cfg(feature = "test-build")]
fn test_press_keep(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        for _ in 0..200 {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let (tx, rx) = std::sync::mpsc::channel();
            let app2 = app.clone();
            on_main_loop(move || {
                use objc2_app_kit::{NSAlertSecondButtonReturn, NSWindow};
                let Some(w) = app2.get_window(crate::shell::WINDOW) else { return };
                let Ok(ns) = w.ns_window() else { return };
                // SAFETY: tauri's own NSWindow for this window, alive while the window is
                let Some(w) = (unsafe { (ns as *const NSWindow).as_ref() }) else { return };
                if let Some(sheet) = w.attachedSheet() {
                    let waiting = LATER.load(std::sync::atomic::Ordering::SeqCst);
                    test_log(&format!("the shell's question shown as a sheet (a quit waiting: {waiting}); pressed: keep"));
                    w.endSheet_returnCode(&sheet, NSAlertSecondButtonReturn);
                    let _ = tx.send(());
                }
            });
            if rx.recv_timeout(std::time::Duration::from_secs(5)).is_ok() {
                return;
            }
        }
        test_log("the shell's question never showed");
    });
}

/// Quit: the main window is asked to close (its `CloseRequested` runs the gate, which ends the app
/// once the page's writes have landed or the person chose to lose them). With no main window there
/// is nothing staged, and the app ends.
pub fn quit_through_gate(app: &AppHandle) {
    match app.get_window(crate::shell::WINDOW) {
        Some(w) => {
            let _ = w.close();
        }
        None => app.exit(0),
    }
}

/// The test build: Cmd+Q pressed on the main menu so many ms after the start
/// (`OW_DESKTOP_TEST_QUIT_KEY_MS`), as the keyboard's would be: a key-down event handed to the
/// menu's `performKeyEquivalent:`. Whether the menu took it is written to `menu.log`.
#[cfg(feature = "test-build")]
fn test_quit_key(app: &AppHandle) {
    let Some(ms) = std::env::var("OW_DESKTOP_TEST_QUIT_KEY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(ms));
        let _ = app.run_on_main_thread(|| {
            let handled = press_cmd_q();
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("menu.log")) {
                let _ = writeln!(f, "cmd-q handled={handled}");
            }
        });
    });
}

#[cfg(feature = "test-build")]
fn press_cmd_q() -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType};
    use objc2_foundation::{NSPoint, NSString};
    let Some(mtm) = MainThreadMarker::new() else { return false };
    let Some(menu) = NSApplication::sharedApplication(mtm).mainMenu() else { return false };
    let q = NSString::from_str("q");
    let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        NSEventType::KeyDown,
        NSPoint::new(0.0, 0.0),
        NSEventModifierFlags::Command,
        0.0,
        0,
        None,
        &q,
        &q,
        false,
        12, // kVK_ANSI_Q
    );
    match event {
        Some(e) => menu.performKeyEquivalent(&e),
        None => false,
    }
}

#[cfg(test)]
mod tests {
    /// NIT-C: work that ends without an exception gives its value; an `NSException` thrown inside is
    /// caught by `guarded` (the test binary unwinds, as the macOS run file does), counted, and not
    /// passed on: the caller gets `None` and goes on.
    #[test]
    fn an_objective_c_exception_is_caught_and_not_passed_on() {
        assert_eq!(super::guarded("a test", || 7), Some(7));
        let before = super::CAUGHT.with(|c| c.get());
        let r: Option<u8> = super::guarded("a test", || {
            super::throw_exception("OWTestGuarded");
            1
        });
        assert_eq!(r, None);
        assert_eq!(super::CAUGHT.with(|c| c.get()), before + 1);
    }

    /// SHOULD-1: with the hook, a Rust panic on a worker thread ends the whole process by abort
    /// (SIGABRT), as under `panic = "abort"`, though this test binary unwinds. Run in a child of
    /// this test binary, so the abort ends only the child; the child says how far it got.
    #[test]
    fn a_panic_on_a_worker_thread_ends_the_process() {
        if std::env::var("OW_PANIC_CHILD").ok().as_deref() == Some("1") {
            super::abort_on_panic();
            let worker = std::thread::spawn(|| panic!("a worker's panic (the hook's check)"));
            let _ = worker.join();
            // reached only if the panic unwound and the thread died alone
            std::process::exit(3);
        }
        use std::os::unix::process::ExitStatusExt;
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["menu_mac::tests::a_panic_on_a_worker_thread_ends_the_process", "--exact", "--nocapture", "--test-threads=1"])
            .env("OW_PANIC_CHILD", "1")
            .output()
            .unwrap();
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.signal(), Some(libc::SIGABRT), "the child ended {:?}; its stderr: {stderr}", out.status);
        // the default hook still printed the panic first
        assert!(stderr.contains("a worker's panic (the hook's check)"), "{stderr}");
    }
}
