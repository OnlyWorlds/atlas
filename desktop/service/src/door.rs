//! The door, as the rest of the program sees it: a connection is a byte stream; messages are one
//! line of JSON in UTF-8 ended by a line feed (spec §2b). The Windows pipe is in `win::pipe`; the
//! stand-in used by the tests that run anywhere is here (`stand_in`).

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

pub trait Conn: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Conn for T {}
pub type BoxConn = Box<dyn Conn>;

#[derive(Debug)]
pub enum ConnectError {
    /// No door: no service running.
    NotRunning,
    /// The door is held by another program (D3).
    NotOurs,
    Other(std::io::Error),
}

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;
/// How a client reaches the door: the real pipe, or the stand-in.
pub type Connector = Arc<dyn Fn() -> BoxFuture<Result<BoxConn, ConnectError>> + Send + Sync>;

pub const MAX_LINE: usize = 1024 * 1024;
pub const MAX_UNSENT: usize = 16 * 1024 * 1024;

#[derive(Debug)]
pub enum ReadError {
    Closed,
    TooLong,
    Io,
}

/// Reads one line (without its line feed). A line over 1 MB is `TooLong`: the connection closes.
pub async fn read_line<R: AsyncRead + Unpin>(r: &mut BufReader<R>, buf: &mut Vec<u8>) -> Result<(), ReadError> {
    buf.clear();
    loop {
        let chunk = match r.fill_buf().await {
            Ok(c) => c,
            Err(_) => return Err(ReadError::Io),
        };
        if chunk.is_empty() {
            return Err(ReadError::Closed);
        }
        if let Some(i) = chunk.iter().position(|&b| b == b'\n') {
            if buf.len() + i > MAX_LINE {
                return Err(ReadError::TooLong);
            }
            buf.extend_from_slice(&chunk[..i]);
            r.consume(i + 1);
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            return Ok(());
        }
        let n = chunk.len();
        if buf.len() + n > MAX_LINE {
            return Err(ReadError::TooLong);
        }
        buf.extend_from_slice(chunk);
        r.consume(n);
    }
}

/// The sending side of a connection: messages are queued and written in order by one task. More
/// than 16 MB unsent closes the connection (§2b); so does a subscriber 1,000 events behind.
#[derive(Clone)]
pub struct Sender {
    tx: mpsc::UnboundedSender<Out>,
    unsent: Arc<AtomicUsize>,
    events: Arc<AtomicUsize>,
    closed: Arc<std::sync::atomic::AtomicBool>,
}

enum Out {
    Line(String, bool),
    Close,
}

pub const MAX_EVENTS_BEHIND: usize = 1000;

impl Sender {
    pub fn spawn<W: AsyncWrite + Send + Unpin + 'static>(mut w: W) -> (Sender, tokio::task::JoinHandle<()>) {
        let (tx, mut rx) = mpsc::unbounded_channel::<Out>();
        let unsent = Arc::new(AtomicUsize::new(0));
        let events = Arc::new(AtomicUsize::new(0));
        let closed = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (u2, e2, c2) = (unsent.clone(), events.clone(), closed.clone());
        let task = tokio::spawn(async move {
            while let Some(m) = rx.recv().await {
                match m {
                    Out::Line(s, is_event) => {
                        let n = s.len();
                        let ok = w.write_all(s.as_bytes()).await.is_ok() && w.flush().await.is_ok();
                        u2.fetch_sub(n, Ordering::SeqCst);
                        if is_event {
                            e2.fetch_sub(1, Ordering::SeqCst);
                        }
                        if !ok {
                            break;
                        }
                    }
                    Out::Close => break,
                }
            }
            c2.store(true, Ordering::SeqCst);
            let _ = w.shutdown().await;
        });
        (Sender { tx, unsent, events, closed }, task)
    }

    fn push(&self, mut s: String, is_event: bool) -> bool {
        if self.is_closed() {
            return false;
        }
        s.push('\n');
        let n = s.len();
        if self.unsent.fetch_add(n, Ordering::SeqCst) + n > MAX_UNSENT {
            self.close();
            return false;
        }
        if is_event && self.events.fetch_add(1, Ordering::SeqCst) + 1 > MAX_EVENTS_BEHIND {
            self.close();
            return false;
        }
        self.tx.send(Out::Line(s, is_event)).is_ok()
    }

    /// Queues one message. False when the connection is closed (or just closed for being behind).
    pub fn send(&self, s: String) -> bool {
        self.push(s, false)
    }
    pub fn send_event(&self, s: String) -> bool {
        self.push(s, true)
    }
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let _ = self.tx.send(Out::Close);
    }
    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst) || self.tx.is_closed()
    }
    pub fn same(&self, other: &Sender) -> bool {
        Arc::ptr_eq(&self.unsent, &other.unsent)
    }
}

/// The stand-in for the pipe: in-memory connections, for the checks that run anywhere (§6).
pub mod stand_in {
    use super::*;

    #[derive(Clone)]
    pub struct StandIn {
        pub tx: Arc<std::sync::Mutex<Option<mpsc::UnboundedSender<BoxConn>>>>,
    }

    pub fn new() -> (StandIn, mpsc::UnboundedReceiver<BoxConn>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (StandIn { tx: Arc::new(std::sync::Mutex::new(Some(tx))) }, rx)
    }

    impl StandIn {
        pub fn connector(&self) -> Connector {
            let me = self.clone();
            Arc::new(move || {
                let me = me.clone();
                Box::pin(async move {
                    let guard = me.tx.lock().unwrap();
                    let Some(tx) = guard.as_ref() else { return Err(ConnectError::NotRunning) };
                    let (a, b) = tokio::io::duplex(1 << 20);
                    tx.send(Box::new(b)).map_err(|_| ConnectError::NotRunning)?;
                    Ok(Box::new(a) as BoxConn)
                })
            })
        }
        /// The door goes away (a service quit or killed).
        pub fn close(&self) {
            self.tx.lock().unwrap().take();
        }
        /// A new door (a service started again).
        pub fn reopen(&self) -> mpsc::UnboundedReceiver<BoxConn> {
            let (tx, rx) = mpsc::unbounded_channel();
            *self.tx.lock().unwrap() = Some(tx);
            rx
        }
    }
}
