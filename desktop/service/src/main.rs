//! The OnlyWorlds local service (spec job 1): one program, three ways to start it.
//! No argument: the service. `mcp`: the bridge. A verb: one request, one line of JSON.

mod bridge;
mod connect;
mod door;
mod kept;
mod log;
mod paths;
mod sentences;
mod service;
mod sweep;
mod switches;
mod util;
mod verbs;
#[cfg(test)]
mod tests_anywhere;
#[cfg(test)]
mod tests_gate1;
#[cfg(test)]
mod tests_gate2;
#[cfg(test)]
mod tests_gate3;
#[cfg(test)]
mod tests_gate4;
#[cfg(test)]
mod tests_bundle;
#[cfg(windows)]
mod win;

/// The version (bundle job §2c, §8.4): `OW_SERVICE_VERSION` read at compile time, which
/// desktop/scripts/build.mjs sets to the version it gives the app; with none set (the service's own
/// `build:shipped` and `build:test` run alone), Cargo.toml's.
pub const VERSION: &str = match option_env!("OW_SERVICE_VERSION") {
    Some(v) if !v.is_empty() => v,
    _ => env!("CARGO_PKG_VERSION"),
};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None => std::process::exit(run_service()),
        Some("--version") => {
            println!("version {VERSION}");
            std::process::exit(0);
        }
        Some("--help") | Some("-h") | Some("help") => {
            println!("{}", verbs::HELP);
            std::process::exit(0);
        }
        Some("mcp") => std::process::exit(run_bridge()),
        Some("launch") => std::process::exit(verbs::launch(&args[1..])),
        Some(_) => std::process::exit(verbs::run(&args)),
    }
}

/// What the program says when it will not run (§8.8): to standard output and to service.log.
fn refuse(msg: &str, code: i32) -> i32 {
    println!("{msg}");
    logln!("{msg}");
    code
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().expect("runtime")
}

#[cfg(windows)]
fn run_service() -> i32 {
    use service::{conn, Boot, Service};
    // no window on a direct start: a console made for this program alone is given up (O-S2)
    let gave_up_console = win::proc::give_up_own_console();
    // this start's instant: a connect-pending file written after it is another writer's, under way
    let began = std::time::SystemTime::now();
    let sw = match switches::read() {
        Ok(s) => s,
        Err(name) => return refuse(&format!("bad switch {name}"), 4),
    };
    let dir = paths::data_dir(&sw);
    if kept::ensure_data_dir(&dir).is_err() {
        return refuse("the token file cannot be used", 3);
    }
    log::init(dir.join(paths::LOG));
    log::panic_hook();
    if gave_up_console {
        logln!("the console this start was given is given up (no window)");
    }
    if switches::TEST_BUILD {
        let names: Vec<String> = std::env::vars_os().map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        let cwd = std::env::current_dir().map(|p| p.display().to_string()).unwrap_or_default();
        logln!("start pid {} cwd {} env {}", std::process::id(), cwd, names.join(","));
    }
    kept::pause_at(&dir, &sw.pause, "service-start");
    let Ok(sid) = win::sec::user_sid() else { return refuse("another program holds the door", 2) };
    let pipe = paths::pipe_name(&sid, &sw);
    let rt = runtime();
    rt.block_on(async move {
        let (door, first) = match win::pipe::PipeDoor::bind(&pipe, &sid).await {
            Ok(win::pipe::Bound::Listening(d, f)) => (d, f),
            Ok(win::pipe::Bound::AlreadyRunning) => return refuse("already running", 0),
            Ok(win::pipe::Bound::Squatter) | Err(_) => return refuse("another program holds the door", 2),
        };
        // the token, after the pipe is held (D4)
        let token = match kept::service_token(&dir, &sw.pause) {
            Ok(t) => t,
            Err(_) => return refuse("the token file cannot be used", 3),
        };
        connect::clear_pending(&dir, began);
        let kept = kept::Kept::new(dir.clone(), &sw);
        let (quit_tx, mut quit_rx) = tokio::sync::mpsc::unbounded_channel();
        let no_tray = sw.no_tray;
        let tray_start = sw.tray_start;
        let tray_open = sw.tray_open;
        let panic_test = sw.panic;
        let svc = Service::new(Boot { kept, sw, token, data_dir: dir.clone() }, quit_tx);
        logln!("service up, version {VERSION}, state {}", svc.lock().state_str());
        // bundle job §2c: the program files an install renamed aside, once nothing holds them
        if let Some(beside) = paths::own_exe().parent() {
            sweep::sweep(beside);
        }
        // gate 2, note 3: a kept file's temporary file left by a process killed mid-write
        sweep::sweep_kept_tmp(&dir, &sweep::process_alive);
        if !no_tray || tray_start || tray_open {
            // with no tray, OW_SERVICE_TRAY_START (O-M1's check) or OW_SERVICE_TRAY_OPEN (job 2's W7)
            // makes the tray's window alone
            let ui = win::tray::start(svc.clone(), no_tray, tray_start, tray_open);
            *svc.ui.lock().unwrap() = ui;
        }
        if panic_test {
            // O-S1's check: a death on a plain thread leaves its line in service.log
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_millis(500));
                panic!("test: a panic on purpose (OW_SERVICE_PANIC)");
            });
        }
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        tokio::spawn(door.serve(first, tx));
        let s2 = svc.clone();
        tokio::spawn(async move {
            while let Some(c) = rx.recv().await {
                tokio::spawn(conn::handle(s2.clone(), c));
            }
        });
        svc.start_worlds();
        quit_rx.recv().await;
        // Quit ends the program inside 5 s, whatever is open
        svc.ui().quit();
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        std::process::exit(0);
    })
}

#[cfg(not(windows))]
fn run_service() -> i32 {
    refuse("this program's door is written for Windows only", 2)
}

#[cfg(windows)]
fn run_bridge() -> i32 {
    let sw = match switches::read() {
        Ok(s) => s,
        Err(name) => {
            eprintln!("bad switch {name}");
            return 4;
        }
    };
    let dir = paths::data_dir(&sw);
    let rt = runtime();
    let code = rt.block_on(async move {
        let pipe = match win::sec::user_sid() {
            Ok(sid) => paths::pipe_name(&sid, &sw),
            Err(_) => String::new(),
        };
        let exe = paths::own_exe();
        let connect: door::Connector = std::sync::Arc::new(move || {
            let pipe = pipe.clone();
            let exe = exe.clone();
            Box::pin(async move { win::pipe::connect_checked(&pipe, &exe, std::time::Duration::from_secs(2)).await })
        });
        let d1 = dir.clone();
        let d2 = dir.clone();
        let opts = bridge::Opts {
            connect,
            token: std::sync::Arc::new(move || kept::client_token(&d1)),
            kept_stopped: std::sync::Arc::new(move || kept::kept_says_stopped(&d2)),
            launch: std::sync::Arc::new(verbs::launch_from_bridge),
            version: VERSION.to_string(),
            look_every: std::time::Duration::from_secs(5),
            deadline: bridge::CALL_DEADLINE,
        };
        bridge::run(tokio::io::stdin(), tokio::io::stdout(), opts).await;
        0
    });
    // gone inside 300 ms of the input closing: nothing is waited on
    rt.shutdown_timeout(std::time::Duration::from_millis(50));
    code
}

#[cfg(not(windows))]
fn run_bridge() -> i32 {
    eprintln!("this program's door is written for Windows only");
    1
}
