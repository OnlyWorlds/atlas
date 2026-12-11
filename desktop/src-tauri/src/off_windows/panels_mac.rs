//! macOS: the page's script panels. wry 0.57.4 registers its `WKUIDelegate` class
//! (`WryWebViewUIDelegate`) with none of WebKit's three JavaScript panel methods, so a page's
//! `confirm()` answers false and `prompt()` null and no panel shows. The three are added to that
//! class at run time with `class_addMethod`; wry's own methods (the new windows, the file panel, the
//! media permission) stay as they are, since only methods the class lacks are added. WebKit reads
//! which methods its delegate answers when the delegate is set, so the `atlas` view's delegate is set
//! again after. A web view made later (a second window) gets a delegate of the same class, panels
//! included.
//!
//! Each panel is an `NSAlert` run modally on the main thread (WebKit calls the delegate there): the
//! page's message as its text, OK (and Cancel), and a text field holding the default for `prompt`.
//! An `NSAlert` shows no title bar and never the page's address.

use block2::Block;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{msg_send, sel, MainThreadMarker};
use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSTextField, NSView};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize, NSString};
use tauri::{Webview, Window};

use super::{Answer, Kind};

/// WebKit's three JavaScript panel methods of `WKUIDelegate`.
pub fn selectors() -> [Sel; 3] {
    [
        sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:),
        sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:),
        sel!(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:),
    ]
}

fn string_of(s: *mut NSString) -> String {
    unsafe { s.as_ref() }.map(|s| s.to_string()).unwrap_or_default()
}

unsafe extern "C-unwind" fn alert_panel(_this: *mut AnyObject, _cmd: Sel, _webview: *mut AnyObject, message: *mut NSString, _frame: *mut AnyObject, done: *mut Block<dyn Fn()>) {
    let _ = show(Kind::Alert, &string_of(message), "");
    if let Some(done) = unsafe { done.as_ref() } {
        done.call(());
    }
}

unsafe extern "C-unwind" fn confirm_panel(_this: *mut AnyObject, _cmd: Sel, _webview: *mut AnyObject, message: *mut NSString, _frame: *mut AnyObject, done: *mut Block<dyn Fn(Bool)>) {
    let a = show(Kind::Confirm, &string_of(message), "");
    if let Some(done) = unsafe { done.as_ref() } {
        done.call((Bool::new(a.ok),));
    }
}

unsafe extern "C-unwind" fn prompt_panel(_this: *mut AnyObject, _cmd: Sel, _webview: *mut AnyObject, prompt: *mut NSString, default: *mut NSString, _frame: *mut AnyObject, done: *mut Block<dyn Fn(*mut NSString)>) {
    let a = show(Kind::Prompt, &string_of(prompt), &string_of(default));
    let Some(done) = (unsafe { done.as_ref() }) else { return };
    match a.text.filter(|_| a.ok) {
        Some(t) => {
            let s = NSString::from_str(&t);
            done.call((Retained::as_ptr(&s) as *mut NSString,));
        }
        None => done.call((std::ptr::null_mut(),)),
    }
}

/// Adds the three panel methods to `cls` where it lacks them; for each, whether it was added (an
/// existing method is never replaced).
pub fn add_panels(cls: &AnyClass) -> [bool; 3] {
    type AlertFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn()>);
    type ConfirmFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn(Bool)>);
    type PromptFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut NSString, *mut NSString, *mut AnyObject, *mut Block<dyn Fn(*mut NSString)>);
    let [a, c, p] = selectors();
    // SAFETY: each function has the signature its selector's type encoding names (void; self, _cmd,
    // then an object for each argument and a block for the completion handler)
    let (ia, ic, ip) = unsafe {
        (
            std::mem::transmute::<AlertFn, Imp>(alert_panel as AlertFn),
            std::mem::transmute::<ConfirmFn, Imp>(confirm_panel as ConfirmFn),
            std::mem::transmute::<PromptFn, Imp>(prompt_panel as PromptFn),
        )
    };
    let cls = cls as *const AnyClass as *mut AnyClass;
    unsafe {
        [
            objc2::ffi::class_addMethod(cls, a, ia, c"v@:@@@@?".as_ptr()).as_bool(),
            objc2::ffi::class_addMethod(cls, c, ic, c"v@:@@@@?".as_ptr()).as_bool(),
            objc2::ffi::class_addMethod(cls, p, ip, c"v@:@@@@@?".as_ptr()).as_bool(),
        ]
    }
}

/// The panels on wry's delegate class, then the `atlas` view's delegate set again so WebKit reads them.
pub fn install(_window: &Window, atlas: &Webview) {
    let _ = atlas.with_webview(|pv| {
        let webview = pv.inner() as *mut AnyObject;
        let Some(webview) = (unsafe { webview.as_ref() }) else { return };
        let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![webview, UIDelegate] };
        let Some(delegate) = delegate else {
            super::log_installed(serde_json::json!({ "delegate": null }));
            return;
        };
        let cls = delegate.class();
        let added = add_panels(cls);
        unsafe {
            let _: () = msg_send![webview, setUIDelegate: Option::<&AnyObject>::None];
            let _: () = msg_send![webview, setUIDelegate: Some(&*delegate)];
        }
        let answers: Vec<bool> = selectors()
            .into_iter()
            .map(|s| {
                let r: Bool = unsafe { msg_send![&*delegate, respondsToSelector: s] };
                r.as_bool()
            })
            .collect();
        super::log_installed(serde_json::json!({ "class": cls.name().to_string_lossy(), "added": added, "responds": answers }));
    });
}

/// One panel, modal on the main thread. Off the main thread (never, from WebKit) it answers no.
fn show(kind: Kind, message: &str, default: &str) -> Answer {
    let Some(mtm) = MainThreadMarker::new() else { return Answer::no() };
    if super::hidden(kind, message) {
        return Answer::no();
    }
    let alert = NSAlert::new(mtm);
    alert.setMessageText(&NSString::from_str(message));
    let ok = alert.addButtonWithTitle(&NSString::from_str("OK"));
    if kind != Kind::Alert {
        let _ = alert.addButtonWithTitle(&NSString::from_str("Cancel"));
    }
    let field = (kind == Kind::Prompt).then(|| {
        let f = NSTextField::textFieldWithString(&NSString::from_str(default), mtm);
        f.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(280.0, 24.0)));
        let v: &NSView = &f;
        alert.setAccessoryView(Some(v));
        f
    });
    let window = alert.window();
    window.setTitle(&NSString::from_str(crate::words::TITLE));
    if let Some(f) = &field {
        let v: &NSView = f;
        window.setInitialFirstResponder(Some(v));
    }
    // the test build's own press of OK, in the modal panel's run loop mode
    if let Some(ms) = super::test_press_ms() {
        let modes = NSArray::from_retained_slice(&[NSString::from_str("NSModalPanelRunLoopMode")]);
        unsafe {
            let _: () = msg_send![&*ok, performSelector: sel!(performClick:), withObject: Option::<&AnyObject>::None, afterDelay: ms as f64 / 1000.0, inModes: &*modes];
        }
    }
    let pressed_ok = alert.runModal() == NSAlertFirstButtonReturn;
    let text = if pressed_ok { field.map(|f| f.stringValue().to_string()) } else { None };
    let answer = Answer { ok: pressed_ok || kind == Kind::Alert, text };
    super::log_shown(kind, &window.title().to_string(), message, &answer);
    answer
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::runtime::{ClassBuilder, NSObject};
    use objc2::ClassType;
    use std::sync::{Arc, Mutex};

    /// The three methods are added to a delegate class that lacks them, its instances answer
    /// `respondsToSelector:` for each, and a second install adds nothing and breaks nothing. Each
    /// method calls the page's completion handler with the web's "no" when it cannot show a panel
    /// (here, off the main thread): `confirm` false, `prompt` null, `alert` done.
    #[test]
    fn the_three_panels_are_added_to_a_delegate_class_and_answer() {
        let cls = ClassBuilder::new(c"OWPanelsTestDelegate", NSObject::class()).expect("a fresh class").register();
        for s in selectors() {
            assert!(!cls.responds_to(s));
        }
        assert_eq!(add_panels(cls), [true; 3]);
        for s in selectors() {
            assert!(cls.responds_to(s));
        }
        assert_eq!(add_panels(cls), [false; 3]);

        let obj: Retained<AnyObject> = unsafe { msg_send![cls, new] };
        for s in selectors() {
            let r: Bool = unsafe { msg_send![&*obj, respondsToSelector: s] };
            assert!(r.as_bool());
        }
        let msg = NSString::from_str("Delete it?");
        let none = Option::<&AnyObject>::None;

        let got: Arc<Mutex<Vec<String>>> = Arc::default();
        let g = got.clone();
        let done = block2::RcBlock::new(move || g.lock().unwrap().push("alert done".into()));
        let _: () = unsafe { msg_send![&*obj, webView: none, runJavaScriptAlertPanelWithMessage: &*msg, initiatedByFrame: none, completionHandler: &*done] };
        let g = got.clone();
        let done = block2::RcBlock::new(move |ok: Bool| g.lock().unwrap().push(format!("confirm {}", ok.as_bool())));
        let _: () = unsafe { msg_send![&*obj, webView: none, runJavaScriptConfirmPanelWithMessage: &*msg, initiatedByFrame: none, completionHandler: &*done] };
        let g = got.clone();
        let done = block2::RcBlock::new(move |t: *mut NSString| g.lock().unwrap().push(format!("prompt {:?}", unsafe { t.as_ref() }.map(|s| s.to_string()))));
        let dflt = NSString::from_str("Moppetopia");
        let _: () = unsafe { msg_send![&*obj, webView: none, runJavaScriptTextInputPanelWithPrompt: &*msg, defaultText: &*dflt, initiatedByFrame: none, completionHandler: &*done] };
        assert_eq!(*got.lock().unwrap(), vec!["alert done".to_string(), "confirm false".into(), "prompt None".into()]);
    }
}
