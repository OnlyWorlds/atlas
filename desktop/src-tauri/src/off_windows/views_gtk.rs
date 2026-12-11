//! Linux: the window's two views placed as on Windows and macOS. Tauri 2.12 builds a child view on
//! Linux into the window's own vertical `GtkBox` (tauri-runtime-wry's `WindowChild`, wry's
//! `build_gtk`: `pack_start`, expanding), so the app's page and Atlas stacked half and half; and wry
//! applies a view's bounds (`set_position`, `set_size`) only to a view inside a `GtkFixed`, so the
//! box kept them stacked whatever the shell asked. Measured on the runner (the AppImage): the page at
//! (0,0 1280x430), Atlas at (0,430 1280x430) in an 860-high window.
//!
//! Here both are moved once, before the window shows, into one `GtkOverlay` in that box: the app's
//! page is its main child and fills the window; Atlas lies over it as an overlay child, filling it
//! less its margins, which are Atlas's rectangle from `shell::layout` in logical pixels (the top
//! bar's 70 above, the strip's 28 below, nothing at the sides). GTK keeps it placed on every resize;
//! `shell::place` sets the margins again from the same rectangle, a change only when they differ.
//! An overlay child adds nothing to the window's least size, so the window still shrinks to its own.

use gtk::prelude::*;
use std::cell::RefCell;
use tauri::Webview;
use webkit2gtk::WebView;

use crate::panel::Rect;

thread_local! {
    /// The app's page's view, between its `with_webview` and Atlas's (both on the main thread, in order).
    static CHROME: RefCell<Option<WebView>> = const { RefCell::new(None) };
}

/// Atlas's margins in logical pixels, from its rectangle in device pixels (`shell::layout`) in a
/// window of `w` by `h` device pixels at scale `s`: (top, right, bottom, left).
pub fn margins(r: &Rect, w: i64, h: i64) -> (i32, i32, i32, i32) {
    let s = if r.scale > 0.0 { r.scale } else { 1.0 };
    let px = |d: i64| ((d.max(0) as f64) / s).round() as i32;
    (px(r.y), px(w - r.x - r.width), px(h - r.y - r.height), px(r.x))
}

fn set_margins(atlas: &impl IsA<gtk::Widget>, (top, right, bottom, left): (i32, i32, i32, i32)) {
    atlas.set_margin_top(top);
    atlas.set_margin_end(right);
    atlas.set_margin_bottom(bottom);
    atlas.set_margin_start(left);
}

/// The two views out of the window's box and into one overlay (once, at the window's making).
/// `margins` is Atlas's place in it.
pub fn overlay(chrome: &Webview, atlas: &Webview, margins: (i32, i32, i32, i32)) {
    let _ = chrome.with_webview(|p| CHROME.with(|c| *c.borrow_mut() = Some(p.inner())));
    let _ = atlas.with_webview(move |p| {
        let Some(chrome) = CHROME.with(|c| c.borrow_mut().take()) else { return };
        let atlas = p.inner();
        if let Err(why) = into_overlay(&chrome, &atlas, margins) {
            eprintln!("the window's two views were left where Tauri put them: {why}");
        }
    });
}

/// The move itself, on GTK's own widgets.
pub fn into_overlay(chrome: &impl IsA<gtk::Widget>, atlas: &impl IsA<gtk::Widget>, margins: (i32, i32, i32, i32)) -> Result<gtk::Overlay, String> {
    let parent = chrome.parent().ok_or("the app's page has no parent")?;
    let vbox = parent.downcast::<gtk::Box>().map_err(|p| format!("the app's page is in a {}, not a GtkBox", p.type_().name()))?;
    if atlas.parent().as_ref() != Some(vbox.upcast_ref::<gtk::Widget>()) {
        return Err("Atlas is not in the app's page's box".into());
    }
    // the box keeps each view alive only while it holds it: our own references hold them while they move
    let (chrome, atlas) = (chrome.upcast_ref::<gtk::Widget>().clone(), atlas.upcast_ref::<gtk::Widget>().clone());
    let at = vbox.child_position(&chrome);
    vbox.remove(&chrome);
    vbox.remove(&atlas);
    let o = gtk::Overlay::new();
    o.add(&chrome);
    o.add_overlay(&atlas);
    atlas.set_halign(gtk::Align::Fill);
    atlas.set_valign(gtk::Align::Fill);
    set_margins(&atlas, margins);
    vbox.pack_start(&o, true, true, 0);
    vbox.reorder_child(&o, at);
    o.show_all();
    Ok(o)
}

/// Atlas's place again (`shell::place`, on every resize and change of scale).
pub fn place(atlas: &Webview, margins: (i32, i32, i32, i32)) {
    let _ = atlas.with_webview(move |p| set_margins(&p.inner(), margins));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Atlas's rectangle as `shell::layout` makes it off Windows (no panel): 70 logical pixels above,
    /// 28 below, nothing at the sides, at scale 1 and 2.
    #[test]
    fn the_margins_are_the_layout_in_logical_pixels() {
        for s in [1.0, 2.0] {
            let (w, h) = ((1280.0 * s) as i64, (860.0 * s) as i64);
            let r = crate::shell::layout(w, h, s);
            assert_eq!(margins(&r, w, h), (70, 0, 28, 0), "scale {s}");
        }
    }

    /// The move on real views (WebKitGTK's, packed as wry packs them, under the job's virtual
    /// display), run in a child of this test binary so GTK starts on that child's one test thread.
    #[test]
    fn the_two_views_move_into_one_overlay() {
        if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
            eprintln!("no display: the GTK check is not run here");
            return;
        }
        let out = std::process::Command::new(std::env::current_exe().expect("this test binary"))
            .args(["--exact", "views_gtk::tests::overlay_check", "--nocapture", "--test-threads=1"])
            .env("OW_OVERLAY_CHECK", "1")
            .output()
            .expect("the child starts");
        let said = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && said.contains("OVERLAY CHECK HELD"), "the overlay check did not hold ({:?}): {said}", out.status);
    }

    /// The check itself, run only as `the_two_views_move_into_one_overlay`'s child: two views packed
    /// in a box after a widget of its own (as a menu would be) end in one overlay in the page's place
    /// in the box, the page its main child filling it, Atlas over it filling it less its margins; a
    /// second move changes nothing.
    #[test]
    fn overlay_check() {
        if std::env::var_os("OW_OVERLAY_CHECK").is_none() {
            return;
        }
        gtk::init().expect("GTK starts under the display");
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        let vbox = gtk::Box::new(gtk::Orientation::Vertical, 0);
        window.add(&vbox);
        let menu = gtk::Label::new(Some("before"));
        vbox.pack_start(&menu, false, false, 0);
        let chrome = WebView::new();
        let atlas = WebView::new();
        vbox.pack_start(&chrome, true, true, 0);
        vbox.pack_start(&atlas, true, true, 0);
        window.set_default_size(1280, 860);
        let o = into_overlay(&chrome, &atlas, (70, 0, 28, 0)).expect("moved");
        assert_eq!(vbox.children().len(), 2, "the label and the overlay");
        assert_eq!(vbox.child_position(&o), 1, "where the page was");
        assert_eq!(o.child().as_ref(), Some(chrome.upcast_ref::<gtk::Widget>()));
        assert_eq!(atlas.parent().as_ref(), Some(o.upcast_ref::<gtk::Widget>()));
        assert_eq!((atlas.margin_top(), atlas.margin_end(), atlas.margin_bottom(), atlas.margin_start()), (70, 0, 28, 0));
        window.show_all();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while std::time::Instant::now() < until && atlas.allocated_height() <= 1 {
            while gtk::events_pending() {
                gtk::main_iteration();
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let (c, a) = (chrome.allocation(), atlas.allocation());
        eprintln!("page {}x{}, Atlas {}x{}, label {}", c.width(), c.height(), a.width(), a.height(), menu.allocated_height());
        assert_eq!(c.width(), 1280, "the page fills the overlay's width");
        assert_eq!(c.height() + menu.allocated_height(), 860, "the page fills the window below the label");
        assert_eq!((a.width(), a.height()), (1280, c.height() - 70 - 28), "Atlas fills the overlay less its margins");
        assert!(into_overlay(&chrome, &atlas, (70, 0, 28, 0)).is_err(), "a second move changes nothing");
        assert_eq!(atlas.parent().as_ref(), Some(o.upcast_ref::<gtk::Widget>()));
        println!("OVERLAY CHECK HELD");
    }
}
