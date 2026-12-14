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
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Webview};
use webkit2gtk::WebView;

use crate::panel::Rect;

thread_local! {
    /// The app's page's view, between its `with_webview` and Atlas's (both on the main thread, in order).
    static CHROME: RefCell<Option<WebView>> = const { RefCell::new(None) };
}

/// The overlay's last allocation in logical pixels, the window page's own size: width in the high
/// 32 bits, height in the low, 0 before the first. Written on the main thread (size-allocate), read
/// from any thread that places the views (the test build's drawn switch calls `place` off it).
static PAGE: AtomicU64 = AtomicU64::new(0);

/// The window page's own size in device pixels at scale `s`: the overlay's last allocation, which is
/// the window's content and nothing else. The window's inner size is not: under Wayland GTK draws the
/// window's title bar and shadow itself, and the inner size counts them (measured under a headless
/// weston: 949 high for an 860-high page, so the page's strip was placed below it). None before GTK
/// has allocated the overlay (`shell::place` then keeps the inner size).
pub fn page_size(s: f64) -> Option<(u32, u32)> {
    let packed = PAGE.load(Ordering::Acquire);
    if packed == 0 {
        return None;
    }
    let (w, h) = ((packed >> 32) as i32, (packed & 0xFFFF_FFFF) as i32);
    let s = if s > 0.0 { s } else { 1.0 };
    Some(((w as f64 * s).round() as u32, (h as f64 * s).round() as u32))
}

/// An allocation of the overlay, kept for `page_size`; true when it changed. GTK's "not yet
/// allocated" (1 by 1 or less) is never kept.
fn note_page(w: i32, h: i32) -> bool {
    if w <= 1 || h <= 1 {
        return false;
    }
    let packed = ((w as u32 as u64) << 32) | (h as u32 as u64);
    PAGE.swap(packed, Ordering::AcqRel) != packed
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
/// Each change of the overlay's allocation places both views again (`shell::place`), so the page
/// and Atlas follow the page's own size, never the window's.
pub fn overlay(app: &AppHandle, chrome: &Webview, atlas: &Webview, margins: (i32, i32, i32, i32)) {
    let _ = chrome.with_webview(|p| CHROME.with(|c| *c.borrow_mut() = Some(p.inner())));
    let app = app.clone();
    let _ = atlas.with_webview(move |p| {
        let Some(chrome) = CHROME.with(|c| c.borrow_mut().take()) else { return };
        let atlas = p.inner();
        match into_overlay(&chrome, &atlas, margins) {
            Ok(o) => {
                o.connect_size_allocate(move |_, a| {
                    if note_page(a.width(), a.height()) {
                        crate::shell::place(&app);
                    }
                });
            }
            Err(why) => eprintln!("the window's two views were left where Tauri put them: {why}"),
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
    /// The page's size is the overlay's allocation at the window's scale; GTK's unallocated 1 by 1
    /// is never taken, and an allocation that did not change is not a change.
    #[test]
    fn the_page_size_is_the_overlays_allocation() {
        assert_eq!(page_size(1.0), None, "nothing before the first allocation");
        assert!(!note_page(1, 1));
        assert_eq!(page_size(1.0), None);
        assert!(note_page(1280, 860));
        assert!(!note_page(1280, 860), "the same allocation again is no change");
        assert_eq!(page_size(1.0), Some((1280, 860)));
        assert_eq!(page_size(2.0), Some((2560, 1720)));
        assert!(note_page(1000, 700));
        assert_eq!(page_size(1.25), Some((1250, 875)));
        // another thread reads the same page: `place` called off the main thread (the test build's
        // drawn switch) never falls back to the inner size, which counts Wayland's title bar
        assert_eq!(std::thread::spawn(|| page_size(1.0)).join().unwrap(), Some((1000, 700)));
    }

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
