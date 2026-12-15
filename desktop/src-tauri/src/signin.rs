//! P12: Sign in with OnlyWorlds, from the app. The page makes the PKCE pair
//! and the state as Atlas does (the SDK); the shell listens on
//! `http://127.0.0.1:<a port it picks now>/signin/callback`, from the press to
//! the sign-in's end and never otherwise, and opens the person's own browser
//! at keel's sign-in page. A request on that path carrying `state` and either
//! `code` or keel's `error` is handed to the page, which checks `state` as
//! Atlas's sign-in does on the web. Only an answer the page accepts ends the
//! listening: the browser gets a plain page saying they can go back to the
//! app, and the port closes. A request the page refuses gets an empty `400`
//! and the port keeps listening; any other request an empty `404`. After five
//! minutes with no accepted answer the port closes and the page is told.

use crate::errors::{FsError, FsResult};
use crate::fsops::atlas_only;
use serde::Serialize;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Url, Webview};

/// keel's client for the app (round B §7.2).
pub const CLIENT_ID: &str = "onlyworlds-desktop";
pub const CALLBACK_PATH: &str = "/signin/callback";
/// Five minutes from the press (P12).
const LIMIT: Duration = Duration::from_secs(300);
/// How long a browser's request waits for the page's word before it is refused: longer than the
/// page's own bound on the token trade (120 s, onlyworlds-sign-in.ts), so a slow trade is never
/// answered 400 while the page is still at work (the gate's MUST-1).
const PAGE_WAIT: Duration = Duration::from_secs(150);

/// The sign-in pages the shell may open: production's, and in the test build keel's test site (round B §7.2).
fn sign_in_hosts() -> Vec<&'static str> {
    #[allow(unused_mut)]
    let mut v = vec!["www.onlyworlds.com"];
    #[cfg(feature = "test-build")]
    v.push("keel-staging.onrender.com");
    v
}

struct Incoming {
    url: String,
    answer: Sender<bool>,
}

struct Session {
    id: String,
    port: u16,
    stop: Arc<AtomicBool>,
    rx: Arc<Mutex<Receiver<Event>>>,
    opened: bool,
}

enum Event {
    Answer(Incoming),
    TimedOut,
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Listening {
    session: String,
    port: u16,
    #[serde(rename = "redirectUri")]
    redirect_uri: String,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Next {
    /// A request on the callback path, carrying state and code or error: the address the browser asked for.
    Answer { url: String },
    /// No answer yet; ask again.
    Waiting,
    /// Five minutes passed: the port is closed.
    Timeout,
    /// This sign-in is over (answered, cancelled, or another one started).
    Closed,
}

const DONE_PAGE: &str = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>OnlyWorlds</title></head><body style=\"font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; line-height: 1.5\"><h1 style=\"font-size: 1.4rem\">You can go back to the app</h1><p>OnlyWorlds has your answer. You can close this page.</p></body></html>";

fn respond(mut s: &TcpStream, status: &str, body: Option<&str>) {
    let (ctype, b) = match body {
        Some(b) => ("text/html; charset=utf-8", b),
        None => ("text/plain", ""),
    };
    let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{b}", b.len());
    let _ = s.flush();
}

/// The request line's target, read from the head (8 KiB at most, 5 s at most).
fn read_target(s: &mut TcpStream) -> Option<(String, String)> {
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < 8192 {
        let n = s.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let head = String::from_utf8_lossy(&buf);
    let line = head.lines().next()?;
    let mut parts = line.split(' ');
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    Some((method, target))
}

/// Is this a request the page should see: the callback path, `state`, and `code` or `error`.
fn callback_of(port: u16, method: &str, target: &str) -> Option<String> {
    // the path exactly as asked, before any parse resolves dot segments (the gate's NOTE-O)
    if method != "GET" || target.split('?').next() != Some(CALLBACK_PATH) {
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1:{port}{target}")).ok()?;
    if url.path() != CALLBACK_PATH {
        return None;
    }
    let mut state = false;
    let mut code_or_error = false;
    for (k, _) in url.query_pairs() {
        match k.as_ref() {
            "state" => state = true,
            "code" | "error" => code_or_error = true,
            _ => {}
        }
    }
    (state && code_or_error).then(|| url.to_string())
}

fn serve(listener: TcpListener, port: u16, session: String, stop: Arc<AtomicBool>, tx: Sender<Event>) {
    let started = Instant::now();
    let _ = listener.set_nonblocking(true);
    loop {
        if stop.load(Ordering::SeqCst) {
            return; // the listener drops here: the port closes
        }
        if started.elapsed() >= LIMIT {
            let _ = tx.send(Event::TimedOut);
            return;
        }
        match listener.accept() {
            Ok((mut s, _)) => {
                let _ = s.set_nonblocking(false);
                let Some((method, target)) = read_target(&mut s) else {
                    respond(&s, "400 Bad Request", None);
                    continue;
                };
                let Some(url) = callback_of(port, &method, &target) else {
                    respond(&s, "404 Not Found", None);
                    continue;
                };
                let (atx, arx) = channel();
                if tx.send(Event::Answer(Incoming { url, answer: atx })).is_err() {
                    respond(&s, "400 Bad Request", None);
                    return;
                }
                let waited = wait_for_page(&arx, &stop, started);
                // no word by a stop, the five minutes or the page's wait: this request is settled
                // here, so a word sent before is still read and a reply after is refused (gate 3's SHOULD-6, SHOULD-7)
                let word = match waited { Waited::Word(w) => w, _ => settle(&session, arx) };
                if word {
                    respond(&s, "200 OK", Some(DONE_PAGE));
                    return; // accepted: the port closes
                }
                respond(&s, "400 Bad Request", None);
                match waited {
                    Waited::Limit => {
                        // the five minutes ran out while the page held this request (gate 2's NOTE-Q)
                        let _ = tx.send(Event::TimedOut);
                        return;
                    }
                    Waited::Stop => return,
                    Waited::Word(_) | Waited::Long => {}
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// How the wait for the page's word on a request ended.
enum Waited {
    /// The page's word (its own end, its sender dropped, is `false`).
    Word(bool),
    /// A stop: a cancel, another press.
    Stop,
    /// The five minutes (gate 2's NOTE-Q).
    Limit,
    /// PAGE_WAIT, with the sign-in still under way.
    Long,
}

/// The page's word on a request it was handed, waited for at most PAGE_WAIT, and never past a
/// stop or the five minutes. Every end but a word is settled by `settle`.
fn wait_for_page(arx: &Receiver<bool>, stop: &AtomicBool, started: Instant) -> Waited {
    let asked = Instant::now();
    loop {
        match arx.recv_timeout(Duration::from_millis(100)) {
            Ok(word) => return Waited::Word(word),
            Err(RecvTimeoutError::Disconnected) => return Waited::Word(false),
            Err(RecvTimeoutError::Timeout) => {}
        }
        if stop.load(Ordering::SeqCst) {
            return Waited::Stop;
        }
        if started.elapsed() >= LIMIT {
            return Waited::Limit;
        }
        if asked.elapsed() >= PAGE_WAIT {
            return Waited::Long;
        }
    }
}

/// A request whose wait ended with no word, settled under PENDING's lock, which `signin_reply`
/// holds while it sends its word (gate 3's SHOULD-6, SHOULD-7):
/// - this session's request is taken if the page holds it, as `end_session` takes it, so a later
///   reply is refused;
/// - a word sent before the lock was taken is read now, so an accept that took PENDING an instant
///   before a stop or the five minutes is answered 200 (the gate's cousin of SHOULD-6);
/// - the receiver drops inside the lock, so a reply to a request the page had not yet been
///   handed is refused by its send.
fn settle(session: &str, arx: Receiver<bool>) -> bool {
    let mut pending = PENDING.lock().unwrap();
    if pending.as_ref().is_some_and(|(id, _)| id == session) {
        pending.take();
    }
    let word = arx.try_recv().unwrap_or(false);
    drop(arx);
    drop(pending);
    word
}

/// Ends this session: its listening stops, and a request the page was checking for it is
/// dropped, so the browser is answered and the port closes at once (gate 2's NOTE-Q).
fn end_session(s: Session) {
    s.stop.store(true, Ordering::SeqCst);
    let mut pending = PENDING.lock().unwrap();
    if pending.as_ref().is_some_and(|(id, _)| *id == s.id) {
        pending.take();
    }
}

fn end_current() {
    let taken = SESSION.lock().unwrap().take();
    if let Some(s) = taken {
        end_session(s);
    }
}

/// Ends the sign-in only if it is still `id`'s, and says whether it was: a press that came after the
/// caller read its session is never ended by it (gate 4's NOTE-AD).
fn end_if(id: &str) -> bool {
    let taken = {
        let mut guard = SESSION.lock().unwrap();
        if !guard.as_ref().is_some_and(|s| s.id == id) {
            return false;
        }
        guard.take()
    };
    if let Some(s) = taken {
        end_session(s);
    }
    true
}

/// The press: a port picked now on 127.0.0.1 (never `localhost`), listening until the sign-in ends.
#[tauri::command(async)]
pub fn signin_listen(webview: Webview) -> FsResult<Listening> {
    atlas_only(&webview)?;
    end_current();
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)).map_err(|e| app_fault(e.to_string()))?;
    let port = listener.local_addr().map_err(|e| app_fault(e.to_string()))?.port();
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = channel();
    let stop2 = stop.clone();
    let id = crate::grants::random_hex(12);
    let id2 = id.clone();
    std::thread::spawn(move || serve(listener, port, id2, stop2, tx));
    *SESSION.lock().unwrap() = Some(Session { id: id.clone(), port, stop, rx: Arc::new(Mutex::new(rx)), opened: false });
    Ok(Listening { session: id, port, redirect_uri: format!("http://127.0.0.1:{port}{CALLBACK_PATH}") })
}

/// Opens the person's own browser at keel's sign-in page: only that page, for the app's client,
/// returning to this sign-in's own port, once per sign-in.
#[tauri::command(async)]
pub fn signin_open(webview: Webview, session: String, url: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let mut guard = SESSION.lock().unwrap();
    let Some(s) = guard.as_mut().filter(|s| s.id == session) else { return Err(no_session()) };
    let u = Url::parse(&url).map_err(|_| FsError::new("TypeError", "not an address"))?;
    let want_redirect = format!("http://127.0.0.1:{}{CALLBACK_PATH}", s.port);
    let q = |k: &str| u.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.to_string());
    let ok = u.scheme() == "https"
        && u.port().is_none()
        && u.host_str().is_some_and(|h| sign_in_hosts().contains(&h))
        && u.path() == "/signin/authorize"
        && q("client_id").as_deref() == Some(CLIENT_ID)
        && q("redirect_uri").as_deref() == Some(want_redirect.as_str())
        && q("code_challenge_method").as_deref() == Some("S256")
        && q("state").is_some_and(|v| !v.is_empty())
        && q("code_challenge").is_some_and(|v| !v.is_empty());
    if !ok || s.opened {
        return Err(app_fault("not this sign-in's page"));
    }
    s.opened = true;
    drop(guard);
    crate::shell::open_in_browser(&u);
    Ok(())
}

/// The next request the browser made on the callback path, for the page to check.
#[tauri::command(async)]
pub fn signin_next(webview: Webview, session: String) -> FsResult<Next> {
    atlas_only(&webview)?;
    let rx = {
        let guard = SESSION.lock().unwrap();
        match guard.as_ref().filter(|s| s.id == session) {
            Some(s) => s.rx.clone(),
            None => return Err(no_session()),
        }
    };
    let ev = rx.lock().unwrap().recv_timeout(Duration::from_secs(20));
    match ev {
        Ok(Event::Answer(inc)) => {
            let url = inc.url.clone();
            PENDING.lock().unwrap().replace((session, inc));
            Ok(Next::Answer { url })
        }
        Ok(Event::TimedOut) => {
            // this session's five minutes: it is ended only if a later press has not replaced it
            end_if(&session);
            Ok(Next::Timeout)
        }
        Err(RecvTimeoutError::Timeout) => Ok(Next::Waiting),
        Err(RecvTimeoutError::Disconnected) => Ok(Next::Closed),
    }
}

/// The request the page is checking now.
static PENDING: Mutex<Option<(String, Incoming)>> = Mutex::new(None);

/// The page's word on the request it was handed: accepted (its own state) ends the sign-in's listening.
#[tauri::command(async)]
pub fn signin_reply(webview: Webview, session: String, accepted: bool) -> FsResult<()> {
    atlas_only(&webview)?;
    let mut pending = PENDING.lock().unwrap();
    if !pending.as_ref().is_some_and(|(id, _)| *id == session) {
        return Err(no_session());
    }
    let Some((_, inc)) = pending.take() else { return Err(no_session()) };
    // sent under PENDING's lock, so `settle` reads it or this send fails; a request already
    // answered (its receiver gone: a stop, the five minutes, the page's wait) is refused (gate 3's SHOULD-6, SHOULD-7)
    let sent = inc.answer.send(accepted).is_ok();
    drop(pending);
    if !sent {
        return Err(no_session());
    }
    if accepted {
        // the accepted answer ends the listening, whenever it comes (P12; the gate's MUST-1): the
        // serving thread stops too, even if its wait for this word had already run out
        let mut guard = SESSION.lock().unwrap();
        if guard.as_ref().is_some_and(|s| s.id == session) {
            if let Some(s) = guard.take() {
                s.stop.store(true, Ordering::SeqCst);
            }
        }
    }
    Ok(())
}

/// The page gave up on this sign-in (a press elsewhere, the window leaving): the port closes.
#[tauri::command(async)]
pub fn signin_cancel(webview: Webview, session: String) -> FsResult<()> {
    atlas_only(&webview)?;
    if !end_if(&session) {
        return Err(no_session());
    }
    Ok(())
}

/// A session that is not the sign-in under way: refused, whatever the page names.
fn no_session() -> FsError {
    FsError::new("InvalidStateError", "no sign-in is under way")
}

/// A sign-in the app could not set up (its port would not open) or a page the app would not open:
/// the app's own trouble, never a folder's refusal (NotAllowedError, which the page words as the
/// folder's permissions). OperationError is read as an unexpected problem, with the report offered.
fn app_fault(msg: impl Into<String>) -> FsError {
    FsError::new("OperationError", msg)
}

#[cfg(test)]
mod fault_tests {
    use super::*;

    #[test]
    fn a_sign_in_the_app_could_not_set_up_is_never_named_as_a_folders_refusal() {
        assert_eq!(app_fault("not this sign-in's page").name, "OperationError");
        // No answer of the sign-in carries the folder's name (spelled in two halves, so this line is no hit).
        assert!(!include_str!("signin.rs").contains(concat!("\"NotAllowed", "Error\"")));
    }
}
